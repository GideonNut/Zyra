import { getFirestoreInstance } from "@/lib/firestore";
import { paymentOwner, blocked } from "@/lib/merchant/gate";
import { issuePaystack } from "@/lib/invoice-registry/paystack";
import { NextRequest, NextResponse } from 'next/server';
import { saveCompanyInvoice } from '@/lib/company-invoice-storage';
import { getBrandBySlug } from '@/lib/brand-storage';
import { hasMobileMoneyPaymentConfiguration } from '@/lib/payment-methods';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const merchantOwner = await paymentOwner(request, body.companySlug, "paystack", body.merchantOwner);
    if (!merchantOwner) return blocked();
    const { customerName, phoneNumber, amount, currency, description, email, companySlug, skipPayment, paymentMethod, selectedItems } = body;

    const isCashSale = paymentMethod === 'cash';
    const isManualMobileSale = !!skipPayment && paymentMethod === 'mobile_money';
    const isCardPayment = paymentMethod === 'card';
    const isMobileMoneyPayment = paymentMethod === 'mobile_money';

    // Validate required fields
    if (!customerName || !amount || !currency) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    if (!/^[A-Z]{3}$/.test(currency) || typeof currency !== "string" ||
        !/^\d{1,12}(?:\.\d{1,2})?$/.test(String(amount)) || Number(amount) <= 0 ||
        (!isCashSale && !isCardPayment && !isMobileMoneyPayment)) {
      return Response.json({ error: "Invalid payment amount, currency or method." }, { status: 400 });
    }
    if (isCashSale || isManualMobileSale) {
      if (!companySlug) {
        return NextResponse.json(
          { error: 'Company slug required for manual sales' },
          { status: 400 }
        );
      }

      const brand = await getBrandBySlug(companySlug);
      if (isCashSale && !brand?.payment?.cashEnabled) {
        return NextResponse.json(
          { error: 'Cash payments are not enabled for this company' },
          { status: 403 }
        );
      }
      if (isManualMobileSale && !brand?.payment?.skipPayments) {
        return NextResponse.json(
          { error: 'Manual sale recording is not enabled for this company' },
          { status: 403 }
        );
      }

      const reference = `${isCashSale ? 'cash' : 'manual'}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      const recordedPaymentMethod: 'cash' | 'mobile_money' = isCashSale ? 'cash' : 'mobile_money';
      const invoiceData = {
        title: customerName,
        description: description || `${isCashSale ? 'Cash' : 'Manual'} sale recorded for ${customerName}`,
        amount: amount.toString(),
        currency,
        paymentMethod: recordedPaymentMethod,
        reference,
        customer: {
          email: email || `${phoneNumber || 'unknown'}@mobilemoney.gh`,
          phone: phoneNumber,
        },
        paid_at: new Date().toISOString(),
        metadata: {
          skip_payment: !isCashSale,
          cash_payment: isCashSale,
          customer_name: customerName,
          phone_number: phoneNumber,
          original_amount: parseFloat(amount),
          original_currency: currency,
          selectedItems: Array.isArray(selectedItems) ? selectedItems : [],
        },
      };

      const savedInvoice = await saveCompanyInvoice(companySlug, invoiceData);
      return NextResponse.json({
        success: true,
        manual: true,
        invoiceId: savedInvoice.id,
        reference: savedInvoice.reference,
      });
    }

    // Convert amount to kobo (Paystack uses kobo for GHS and cents for USD)
    const amountInKobo = Math.round(parseFloat(amount) * (currency === 'GHS' ? 100 : 100));

    if (isCardPayment || isMobileMoneyPayment) {
      const brand = companySlug ? await getBrandBySlug(companySlug) : null;
      const mobileMoneyEnabled = hasMobileMoneyPaymentConfiguration(brand?.payment);
      if (!mobileMoneyEnabled) {
        return NextResponse.json(
          { error: 'Paystack payments are not configured for this company' },
          { status: 403 }
        );
      }
    }

    // Generate a unique reference
    const reference = `zyra_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Initialize Paystack payment
    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: email || `${phoneNumber}@mobilemoney.gh`,
        amount: amountInKobo,
        currency: currency,
        reference: reference,
        metadata: {
          customer_name: customerName,
          phone_number: phoneNumber,
          description: description,
          merchant_owner: merchantOwner,
          company_slug: companySlug || null,
          payment_method: paymentMethod,
          selectedItems: Array.isArray(selectedItems) ? selectedItems : [],
        },
        channels: isCardPayment ? ['card'] : ['mobile_money'],
        callback_url: `${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/payment/callback`,
      }),
    });

    if (!paystackResponse.ok) {
      const errorData = await paystackResponse.json();
      console.error('Paystack initialization failed:', errorData);
      return NextResponse.json(
        { error: 'Failed to initialize payment' },
        { status: paystackResponse.status }
      );
    }

    const data = await paystackResponse.json();
    if (!data.status || data.data?.reference !== reference) {
      return NextResponse.json({ error: "Paystack reference mismatch" }, { status: 502 });
    }
    await getFirestoreInstance().collection("paystackAttempts").doc(reference).create({
      id: reference, merchantOwner, companySlug: companySlug || null, method: paymentMethod,
      domain: process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_") ? "live" : "test",
      time: new Date().toISOString(), currency, amount: String(amountInKobo), status: "pending",
    });
    await issuePaystack(reference, amountInKobo, currency, companySlug);

    return NextResponse.json({
      reference: reference,
      authorization_url: data.data.authorization_url,
      access_code: data.data.access_code,
      email: email || `${phoneNumber}@mobilemoney.gh`,
      amount: amountInKobo,
      currency: currency,
    });
  } catch (error) {
    console.error('Error initializing Paystack payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

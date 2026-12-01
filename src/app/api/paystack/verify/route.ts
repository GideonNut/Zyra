import { NextRequest, NextResponse } from 'next/server';
import { saveInvoice } from '@/lib/invoice-storage';
import { saveCompanyInvoice } from '@/lib/company-invoice-storage';
import { whatsappService } from '@/lib/whatsapp-service';
import { getWhatsAppConfig } from '@/lib/whatsapp-config';
import { getBrandBySlug } from '@/lib/brand-storage';
import { generateReferenceHash } from "@/lib/transaction-hashes";
import { recordTransactionToRegistry } from "@/lib/transaction-recorder";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { reference } = body;

    if (!reference) {
      return NextResponse.json(
        { error: 'Reference is required' },
        { status: 400 }
      );
    }

    // Verify payment with Paystack
    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
    });

    if (!paystackResponse.ok) {
      const errorData = await paystackResponse.json();
      console.error('Paystack verification failed:', errorData);
      return NextResponse.json(
        { error: 'Payment verification failed' },
        { status: paystackResponse.status }
      );
    }

    const data = await paystackResponse.json();

    // Check if payment was successful
    if (data.data.status === 'success') {
      const verifiedPaymentMethod: 'card' | 'mobile_money' =
        data.data.metadata?.payment_method === 'card' || data.data.channel === 'card'
          ? 'card'
          : 'mobile_money';

      // Record transaction on Stellar
      try {
        const amount = BigInt(data.data.amount.toString());
        const referenceHash = generateReferenceHash(
          data.data.reference,
          (data.data.amount / 100).toString(),
          data.data.metadata?.customer_name || 'Customer',
          Math.floor(Date.now() / 1000)
        );

        const companySlug: string | undefined = data.data.metadata?.company_slug || undefined;
        let merchant = process.env.NEXT_PUBLIC_STELLAR_RECEIVER || "STELLAR_MOBILE_MONEY";
        if (companySlug) {
          try {
            const brand = await getBrandBySlug(companySlug);
            if (brand?.payment?.receiver) {
              merchant = brand.payment.receiver;
            }
          } catch {
            // keep fallback merchant
          }
        }

        const registryRecord = await recordTransactionToRegistry({
          merchant,
          payer: data.data.customer?.customer_code || "unknown",
          amount: amount,
          token: data.data.currency || "GHS",
          referenceHash: referenceHash,
          paymentMethod: verifiedPaymentMethod,
          paymentReference: data.data.reference,
          customerName: data.data.metadata?.customer_name || 'Customer',
          description: data.data.metadata?.description,
        });

        if (registryRecord.success) {
          console.log('Transaction recorded to registry:', registryRecord.hash);
        } else {
          console.warn('Failed to record transaction to registry:', registryRecord.error);
        }
      } catch (registryError) {
        console.error('Error recording to transaction registry:', registryError);
        // Don't fail payment verification if registry recording fails
      }

      // Create invoice for successful mobile money payment
      try {
        const invoiceData = {
          title: data.data.metadata?.customer_name || 'Mobile Money Payment',
          description: data.data.metadata?.description || `Payment via mobile money - ${data.data.reference}`,
          amount: data.data.amount.toString(),
          currency: data.data.currency,
          paymentMethod: verifiedPaymentMethod,
          reference: data.data.reference,
          customer: data.data.customer,
          paid_at: data.data.paid_at,
          metadata: {
            paystack_reference: data.data.reference,
            paystack_transaction_id: data.data.id,
            customer_name: data.data.metadata?.customer_name,
            phone_number: data.data.metadata?.phone_number,
            original_amount: data.data.amount / 100,
            original_currency: data.data.currency,
            selectedItems: Array.isArray(data.data.metadata?.selectedItems) ? data.data.metadata.selectedItems : [],
          }
        };

        // Store the invoice data with company scoping if company slug is available
        const companySlug: string | undefined = data.data.metadata?.company_slug || undefined;
        if (companySlug) {
          const savedInvoice = await saveCompanyInvoice(companySlug, invoiceData);
          console.log('Mobile Money Payment Invoice Created and Saved (Company):', companySlug, savedInvoice.id);
        } else {
          const savedInvoice = await saveInvoice(invoiceData);
          console.log('Mobile Money Payment Invoice Created and Saved (Global):', savedInvoice.id);
        }

        // Send WhatsApp notification using per-brand settings if available, otherwise env
        const phoneNumber = data.data.metadata?.phone_number;
        if (phoneNumber) {
          try {
            const companySlug: string | undefined = data.data.metadata?.company_slug || undefined;
            if (companySlug) {
              // try load brand config from Firestore
              try {
                const brand = await getBrandBySlug(companySlug);
                if (brand?.whatsapp?.enabled && brand.whatsapp.accessToken && brand.whatsapp.phoneNumberId) {
                  const creds = { 
                    accessToken: brand.whatsapp.accessToken, 
                    phoneNumberId: brand.whatsapp.phoneNumberId 
                  };
                  const ok = await whatsappService.sendPaymentSuccessNotificationWithCredentials(
                    creds,
                    phoneNumber,
                    data.data.metadata?.customer_name || 'Customer',
                    (data.data.amount / 100).toFixed(2),
                    data.data.currency,
                    'mobile_money',
                    data.data.reference
                  );
                  if (ok) console.log('WhatsApp (brand) notification sent successfully');
                } else {
                  // fallback to env-based if globally enabled
                  const whatsappConfig = getWhatsAppConfig();
                  if (whatsappConfig.enabled && whatsappService.isConfigured()) {
                    await whatsappService.sendPaymentSuccessNotification(
                      phoneNumber,
                      data.data.metadata?.customer_name || 'Customer',
                      (data.data.amount / 100).toFixed(2),
                      data.data.currency,
                      'mobile_money',
                      data.data.reference
                    );
                    console.log('WhatsApp (env) notification sent successfully');
                  }
                }
              } catch {
                // if brand config not found or invalid, fallback to env
                const whatsappConfig = getWhatsAppConfig();
                if (whatsappConfig.enabled && whatsappService.isConfigured()) {
                  await whatsappService.sendPaymentSuccessNotification(
                    phoneNumber,
                    data.data.metadata?.customer_name || 'Customer',
                    (data.data.amount / 100).toFixed(2),
                    data.data.currency,
                    'mobile_money',
                    data.data.reference
                  );
                  console.log('WhatsApp (env) notification sent successfully');
                }
              }
            } else {
              const whatsappConfig = getWhatsAppConfig();
              if (whatsappConfig.enabled && whatsappService.isConfigured()) {
                await whatsappService.sendPaymentSuccessNotification(
                  phoneNumber,
                  data.data.metadata?.customer_name || 'Customer',
                  (data.data.amount / 100).toFixed(2),
                  data.data.currency,
                  'mobile_money',
                  data.data.reference
                );
                console.log('WhatsApp (env) notification sent successfully');
              }
            }
          } catch (whatsappError) {
            console.error('Error sending WhatsApp notification:', whatsappError);
            // Don't fail the payment verification if WhatsApp notification fails
          }
        }

      } catch (invoiceError) {
        console.error('Error creating invoice for mobile money payment:', invoiceError);
        // Don't fail the payment verification if invoice creation fails
      }

      return NextResponse.json({
        success: true,
        status: data.data.status,
        amount: data.data.amount,
        currency: data.data.currency,
        reference: data.data.reference,
        customer: data.data.customer,
        paid_at: data.data.paid_at,
        invoice_created: true,
      });
    } else {
      return NextResponse.json(
        { error: 'Payment not successful', status: data.data.status },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error('Error verifying Paystack payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

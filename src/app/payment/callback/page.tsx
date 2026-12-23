"use client";

import { InvoiceProof } from "@/components/invoice-proof";

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, X } from '@/design-system/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

function PaymentCallbackContent() {
  const searchParams = useSearchParams();
  const reference = searchParams.get('reference');
  const [result, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [description, setMessage] = useState('');

  const status = reference ? result : 'error';
  const message = reference ? description : 'Payment reference was not returned. Please try again.';
  useEffect(() => {
    if (!reference) return;

    let cancelled = false;
    async function verifyPayment() {
      try {
        const response = await fetch('/api/paystack/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference }),
        });

        if (!response.ok) {
          throw new Error('Payment could not be verified');
        }

        if (!cancelled) {
          setStatus('success');
          setMessage('Payment successful! Your transaction has been completed.');
        }
      } catch (error) {
        console.error('Failed to verify Paystack callback:', error);
        if (!cancelled) {
          setStatus('error');
          setMessage('Payment failed or could not be verified. Please try again.');
        }
      }
    }

    void verifyPayment();
    return () => {
      cancelled = true;
    };
  }, [reference]);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="flex items-center justify-center gap-2">
            {status === 'success' ? (
              <Check className="h-8 w-8 text-green-500" />
            ) : status === 'error' ? (
              <X className="h-8 w-8 text-red-500" />
            ) : (
              <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            )}
            {status === 'loading' ? 'Processing...' : status === 'success' ? 'Payment Successful' : 'Payment Failed'}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-center space-y-4">
          <p className="text-muted-foreground">{message}</p>
          {status === "success" && <InvoiceProof reference={searchParams.get("reference") || ""} paid />}
          <Button 
            onClick={() => window.close()} 
            className="w-full"
            variant={status === 'success' ? 'default' : 'outline'}
          >
            Close
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export default function PaymentCallback() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="flex items-center justify-center gap-2">
              <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              Processing...
            </CardTitle>
          </CardHeader>
          <CardContent className="text-center space-y-4">
            <p className="text-muted-foreground">Loading payment status...</p>
          </CardContent>
        </Card>
      </div>
    }>
      <PaymentCallbackContent />
    </Suspense>
  );
}

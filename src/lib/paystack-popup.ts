// InlineJS v2 resumes a server-initialized payment. Its callbacks are UI
// signals only. The server verifies the invoice's own reference.
type Popup = {
  resumeTransaction(
    code: string,
    callbacks: {
      onSuccess(): void;
      onCancel(): void;
      onError(): void;
    },
  ): void;
};
type Constructor = new () => Popup;
let loading: Promise<Popup> | undefined;

export function loadPaystack() {
  if (loading) return loading;
  loading = new Promise<Popup>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://js.paystack.co/v2/inline.js";
    script.async = true;
    script.onerror = () => reject(Error("Paystack unavailable"));
    script.onload = () => {
      try {
        const Paystack = (window as unknown as { PaystackPop: Constructor })
          .PaystackPop;
        resolve(new Paystack());
      } catch (error) {
        reject(error);
      }
    };
    document.head.appendChild(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export function openPaystack(popup: Popup, accessCode: string) {
  return new Promise<boolean>((resolve, reject) => {
    if (!accessCode) throw Error("Missing checkout code");
    popup.resumeTransaction(accessCode, {
      onSuccess: () => resolve(true),
      onCancel: () => resolve(false),
      onError: () => reject(Error("Paystack unavailable")),
    });
  });
}

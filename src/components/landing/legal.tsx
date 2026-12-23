import { Dialog } from "@base-ui/react/dialog";
import { X } from "@/design-system/icons";

const documents = [
  {
    title: "Privacy Policy",
    sections: [
      ["What we collect", "Zyra processes account and business details, invoice information, payment references and the messages you send us. Only include customer information needed for the sale."],
      ["How we use it", "We use these records to sign you in, verify businesses, process payments, show sales history and answer support requests."],
      ["Payment and verification partners", "Service providers may process information to verify identity or complete payments. Crypto transactions can expose addresses and amounts on public networks. Those records may be permanent."],
      ["Your information", "Use Get support in the contact form to ask about access, corrections or deletion. Never send passwords, verification codes or wallet keys."],
    ],
  },
  {
    title: "Terms of Service",
    sections: [
      ["Using Zyra", "Use Zyra only for lawful sales you’re authorised to make. Provide accurate business information and complete the required identity checks before receiving online payments."],
      ["Your account", "Keep access to your account secure. Contact support promptly if you suspect someone else is using it."],
      ["Invoices and payments", "Check invoice details, currency, network and recipient before confirming a payment. Payment providers may charge fees or delay processing. Crypto transfers may be irreversible."],
      ["Orders and disputes", "Merchants are responsible for fulfilling orders, handling returns and keeping accurate sales records. For an issue with a payment, contact support with the invoice reference."],
    ],
  },
];

export function Legal() {
  return (
    <nav aria-label="Legal" className="legal-links">
      {documents.map(({ title, sections }) => (
        <Dialog.Root key={title}>
          <Dialog.Trigger>{title}</Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className="zyra-legal-shade" />
            <Dialog.Popup className="zyra-legal">
              <header>
                <Dialog.Title>{title}</Dialog.Title>
                <Dialog.Close aria-label="Close">
                  <X size={19} />
                </Dialog.Close>
              </header>
              <Dialog.Description>
                Draft for review · Not yet in effect
              </Dialog.Description>
              {sections.map(([heading, body]) => (
                <section key={heading}>
                  <h3>{heading}</h3>
                  <p>{body}</p>
                </section>
              ))}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      ))}
    </nav>
  );
}

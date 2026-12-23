"use client";
import { ThirdwebProvider } from "thirdweb/react";
import { useState } from "react";
import { Button } from "./ui/button";
import { authPost, sessionChanged } from "./shop-session";
import { useActiveAccount } from "thirdweb/react";
import { ConnectButton, WalletConnectButton } from "./connect-button";
import { DisconnectButton } from "./disconnect-button";

export default function LinkBusiness(
  props: Parameters<typeof ImportBusiness>[0],
) {
  return (
    <ThirdwebProvider>
      <ImportBusiness {...props} />
    </ThirdwebProvider>
  );
}
function ImportBusiness({
  email,
  kind,
  expanded,
}: {
  email: string;
  kind: string;
  expanded: boolean;
}) {
  const account = useActiveAccount();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);
  return (
    <details open={expanded} className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Link an existing business with WalletConnect or email
      </summary>
      <div className="grid gap-3 pt-3">
        <p>
          Connect your original account once to link its existing businesses to{" "}
          {email}. Future sign-ins use email.
        </p>
        {!account ? (
          <>
            <ConnectButton id="email" isEmailSignIn>
              Use original email
            </ConnectButton>
            <ConnectButton id="io.metamask" variant="outline">
              MetaMask
            </ConnectButton>
            <WalletConnectButton />
          </>
        ) : (
          <>
            <p>
              Only approve if you control both accounts. This gives that email
              access to all businesses linked to your original account.
            </p>
            <Button
              disabled={pending}
              onClick={async () => {
                setPending(true);
                setFailure(false);
                try {
                  const { message, ...fields } = await authPost("link", {
                    owner: account.address.toLowerCase(),
                    kind,
                  });
                  const signature = await account.signMessage({ message });
                  await authPost("link", { ...fields, signature });
                  sessionChanged();
                } catch {
                  setFailure(true);
                } finally {
                  setPending(false);
                }
              }}
            >
              Confirm ownership
            </Button>
            <DisconnectButton />
          </>
        )}
        {failure && (
          <p role="alert">
            Couldn’t link this account. Check that you used the original account
            and try again.
          </p>
        )}
      </div>
    </details>
  );
}

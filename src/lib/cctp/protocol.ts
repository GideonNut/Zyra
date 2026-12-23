// Circle CCTP V2 deployments. Never derive these from user input.
// https://developers.circle.com/cctp/references/stellar-contracts
import { StrKey } from "@stellar/stellar-sdk";

export const live = process.env.NEXT_PUBLIC_STELLAR_NETWORK === "public";
export const USDC = live ? "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" : "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const MESSENGER = live ? "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d" : "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
export const FORWARDER = live ? "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T" : "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
const MINTER = live ? "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL" : "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
export const SOURCE = 6;
export const DESTINATION = 27;
export const FINALITY = 2000;
export const forwarderBytes = Buffer.from(StrKey.decodeContract(FORWARDER));

export function baseUnits(stroops: string) {
  if (!/^[1-9]\d{0,18}$/.test(stroops) || BigInt(stroops) > BigInt("9223372036854775807") ||
      BigInt(stroops) % BigInt(10) !== BigInt(0)) {
    throw new Error("Use a positive USDC amount with at most six decimal places.");
  }
  return BigInt(stroops) / BigInt(10);
}

export function hook(receiver: string, invoice: string) {
  if (!StrKey.isValidEd25519PublicKey(receiver) && !StrKey.isValidContract(receiver)) throw new Error("Invalid Stellar recipient.");
  // Reserved bytes and version stay zero. The invoice tag follows the strkey.
  const header = Buffer.alloc(32);
  header.writeUInt32BE(receiver.length, 28);
  return Buffer.concat([header, Buffer.from(receiver), Buffer.from((live ? "zyra:public:" : "zyra:test:") + invoice)]);
}

export type Order = { id: string; receiver: string; amount: string; payer?: string };

// Check the signed message itself. The Stellar contracts verify Circle's signatures
// and enforce nonce uniqueness when mint_and_forward executes.
export function matchesOrder(message: Buffer, order: Order) {
  const word = (offset: number) => message.subarray(offset, offset + 32);
  const evm = (address: string) => Buffer.from(address.slice(2).padStart(64, "0"), "hex");
  const tag = hook(order.receiver, order.id);
  return message.length === 376 + tag.length &&
    message.readUInt32BE(0) === 1 &&
    message.readUInt32BE(4) === SOURCE &&
    message.readUInt32BE(8) === DESTINATION &&
    word(44).equals(evm(MESSENGER)) &&
    word(76).equals(StrKey.decodeContract(MINTER)) &&
    word(108).equals(forwarderBytes) &&
    message.readUInt32BE(140) === FINALITY &&
    message.readUInt32BE(144) >= FINALITY &&
    message.readUInt32BE(148) === 1 &&
    word(152).equals(evm(USDC)) &&
    word(184).equals(forwarderBytes) &&
    BigInt("0x" + word(216).toString("hex")) === baseUnits(order.amount) &&
    // Circle V2 messageSender is 100 bytes into the burn body. Historical
    // jobs created before payment intents may lack a recorded Base payer.
    (order.payer === undefined || (/^0x[0-9a-f]{40}$/i.test(order.payer) &&
      word(248).equals(evm(order.payer)))) &&
    word(280).equals(Buffer.alloc(32)) && word(312).equals(Buffer.alloc(32)) &&
    message.subarray(376).equals(tag);
}

// Buffer.from(hex) silently truncates malformed input. Reject the entire field.
export function decodeCircleBytes(value: unknown) {
  if (typeof value !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(value)) return null;
  return Buffer.from(value.slice(2), "hex");
}

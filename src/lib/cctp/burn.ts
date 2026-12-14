import { encode, getContract, prepareContractCall } from "thirdweb";
import { base, baseSepolia } from "thirdweb/chains";
import { client } from "@/lib/constants";
import { baseUnits, DESTINATION, FINALITY, forwarderBytes, hook, live, MESSENGER, Order, USDC } from "./protocol";

export async function burnPlan(order: Order) {
  const amount = baseUnits(order.amount);
  const forwarder = `0x${forwarderBytes.toString("hex")}` as const;
  const chain = live ? base : baseSepolia;
  const data = await encode(prepareContractCall({
    contract: getContract({ client, chain, address: MESSENGER }),
    method: "function depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)",
    params: [amount, DESTINATION, forwarder, USDC, forwarder, BigInt(0), FINALITY,
      `0x${hook(order.receiver, order.id).toString("hex")}`],
  }));
  return { chainId: chain.id, amount: amount.toString(), messenger: MESSENGER, token: USDC, data };
}

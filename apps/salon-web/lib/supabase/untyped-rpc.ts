type RpcResult = { data: unknown; error: { message?: string } | null };

type UntypedRpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<RpcResult>;
};

/** Calls a database function that the generated Database types do not list yet. */
export function callUntypedRpc(
  client: unknown,
  fn: string,
  args?: Record<string, unknown>,
): PromiseLike<RpcResult> {
  return (client as UntypedRpcClient).rpc(fn, args);
}

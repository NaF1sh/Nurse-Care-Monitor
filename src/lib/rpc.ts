import { supabase } from "@/integrations/supabase/client";

type RpcReply = { data: unknown; error: { code?: string; message?: string } | null };

/**
 * Calls an RPC that the generated Supabase types do not know yet (added by migration 0001).
 * The generated types file is not edited by hand; regenerate it after the migration is applied.
 */
export function untypedRpc(fn: string, args?: Record<string, unknown>): Promise<RpcReply> {
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    f: string,
    a?: Record<string, unknown>,
  ) => PromiseLike<RpcReply>;
  return Promise.resolve(rpc(fn, args));
}

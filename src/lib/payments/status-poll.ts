import { and, eq, lt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

export const STATUS_POLL_MIN_INTERVAL_MS = 10_000;
/** Atomically acquire one provider polling slot across independent connections. */
export async function claimStatusPoll(paymentId:string,now=new Date()):Promise<boolean>{
  const rows=await getDb().update(schema.payments).set({updatedAt:now})
    .where(and(eq(schema.payments.id,paymentId),lt(schema.payments.updatedAt,new Date(now.getTime()-STATUS_POLL_MIN_INTERVAL_MS))))
    .returning({id:schema.payments.id});
  return rows.length===1;
}

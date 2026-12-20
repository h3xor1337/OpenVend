"use server";
import { revalidatePath } from "next/cache";
import { requireAdminSession } from "@/lib/session";
import { requireShop } from "@/lib/shop";
import { runStockMigration, StockMigrationError, type StockMigrationSummary } from "@/lib/stock-migration";

export async function previewStockImport(raw:string,mode:"preview"|"apply"):Promise<{error:string|null;summary:StockMigrationSummary|null}> {
  await requireAdminSession();
  const shop=await requireShop();
  try{
    const summary=await runStockMigration(shop.id,raw,mode);
    if(mode==="apply")revalidatePath("/admin/products");
    return {error:null,summary};
  }catch(error){
    // Database and validation errors may embed inputs; never log or return them.
    return {error:error instanceof StockMigrationError?error.message:"Import failed; no stock was committed",summary:null};
  }
}

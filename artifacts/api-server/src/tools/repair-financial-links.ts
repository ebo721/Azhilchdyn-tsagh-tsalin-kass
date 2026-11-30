/**
 * Operator CLI. Dry-run is a database-enforced read-only transaction.
 * Production application always needs an independently approved manifest.
 */
import { readFile, open, mkdir } from "node:fs/promises";
import { resolve, relative } from "node:path";
export {};
const args=process.argv.slice(2).filter(a=>a!=="--");
const supported=new Set(["env","out","apply","manifest","approve","ids","operator-id","recovery-confirmed","confirm-production-writes"]);
const options=new Map<string,string>();
for(const arg of args){
  const match=/^--([a-z-]+)(?:=(.+))?$/.exec(arg);
  if(!match || !supported.has(match[1]!) || options.has(match[1]!))throw new Error("Unknown or repeated financial-repair option");
  options.set(match[1]!,match[2]??"true");
}
const environment=options.get("env")??"development";
if(environment!=="development" && environment!=="production")throw new Error("Use --env=development|production");
const apply=options.get("apply")==="true";
if(options.has("apply") && !apply)throw new Error("Use bare --apply");
if(!apply && ["manifest","approve","ids","operator-id","recovery-confirmed","confirm-production-writes"].some(k=>options.has(k))){
  throw new Error("Application options require explicit --apply");
}
if(environment==="production"){
  if(!process.env.PRODUCTION_DATABASE_URL)throw new Error("Production database connection is required");
  process.env.DATABASE_URL=process.env.PRODUCTION_DATABASE_URL;
}
// Dynamic imports must stay after environment selection.
const {pool}=await import("@workspace/db");
const {inspectFinancialLinks,applyFinancialPlan}=await import("../lib/financial-link-repair.js");
const {planDigest}=await import("../lib/financial-link-plan.js");
const {z}=await import("zod");
const scalar=z.union([z.string(),z.number().int(),z.null()]);
const manifestSchema=z.object({
  version:z.literal(1),environment:z.enum(["development","production"]),generatedAt:z.string(),
  actions:z.array(z.object({
    id:z.string(),bankId:z.number().int().positive(),cashId:z.number().int().positive().nullable(),
    kind:z.enum(["link","clear_void","reverse_duplicate"]),keepJournalId:z.number().int().positive().nullable(),
    reverseJournalId:z.number().int().positive().nullable(),amount:z.number().positive(),
    evidenceHash:z.string().regex(/^[a-f0-9]{64}$/),financialEffect:z.string(),
    patches:z.array(z.object({table:z.enum(["bank","purchase","journal"]),id:z.number().int().positive(),
      before:z.record(scalar),after:z.record(scalar)}).strict()),
  }).strict()).max(10000),
  review:z.array(z.object({id:z.string(),bankId:z.number().optional(),expenseId:z.number().optional(),
    cashId:z.number().optional(),amount:z.number().optional(),reason:z.string(),options:z.array(z.string()).optional(),
    facts:z.record(z.unknown()).optional()}).strict()),
  digest:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
try{
  let output: Awaited<ReturnType<typeof open>> | undefined;
  if(apply && !options.has("out"))throw new Error("Apply requires a new --out audit receipt under generated-artifacts");
  if(options.has("out")){
    const root=resolve(import.meta.dirname,"../../../..","generated-artifacts");
    const file=resolve(options.get("out")!);
    const child=relative(root,file);
    if(child.startsWith("..") || !child || !file.endsWith(".json"))throw new Error("Store sensitive reports as .json files under generated-artifacts");
    await mkdir(root,{recursive:true});
    output=await open(file,"wx",0o600);
  }
  let result: unknown;
  try {
  if(apply){
    const manifestPath=options.get("manifest"),digest=options.get("approve"),ids=options.get("ids"),actor=options.get("operator-id");
    if(!manifestPath || !digest || !ids || !actor || !/^[1-9]\d*$/.test(actor))throw new Error("Manifest, exact approval digest, explicit IDs and administrator operator ID are required");
    const manifest=manifestSchema.parse(JSON.parse(await readFile(manifestPath,"utf8")));
    if(manifest.environment!==environment || manifest.digest!==planDigest(manifest))throw new Error("Manifest environment or digest mismatch");
    await output!.writeFile(JSON.stringify({state:"prepared",digest,actionIds:ids.split(","),environment}));
    await output!.sync();
    result=await applyFinancialPlan({manifest,approvedDigest:digest,actionIds:ids.split(","),operatorId:Number(actor),
      recoveryConfirmed:options.get("recovery-confirmed")==="true",
      productionWritesConfirmed:options.get("confirm-production-writes")==="true"});
  }else{
    result=await inspectFinancialLinks(environment);
  }
  if(output){
    await output.truncate(0);
    await output.write(JSON.stringify(result,null,2),0,"utf8");
    await output.sync();
  }
  process.stdout.write(JSON.stringify(apply?result:{environment,readOnly:true,digest:(result as {digest:string}).digest,
    eligible:(result as {actions:unknown[]}).actions.length,review:(result as {review:unknown[]}).review.length,
    report:options.get("out")??null},null,2)+"\n");
  } finally { await output?.close(); }
}catch(error){
  // Never print connection errors with credential-bearing driver context.
  process.stderr.write(error instanceof Error ? error.message+"\n" : "Financial repair failed\n");
  process.exitCode=1;
}finally{await pool.end();}

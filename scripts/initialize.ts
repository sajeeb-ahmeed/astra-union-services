import pg from 'pg';
import {createHash,randomUUID} from 'node:crypto';
import {serviceCatalog,allServiceSchemaVersions,getCatalogPreviewSchema,stableSchemaJson} from '@astra/shared-schemas';
import {hashPassword,isCommonPassword} from '../apps/api/src/security.js';
import {citizenDataAvailable,protectPayloadIdentity} from '../apps/api/src/citizen-data.js';
const connectionString=process.env.DATABASE_ADMIN_URL,email=process.env.OWNER_EMAIL,password=process.env.OWNER_PASSWORD;
if(!connectionString||!email||!/^\S+@\S+\.\S+$/.test(email)||!password||password.length<16||password==='Demo-Phase1!'||isCommonPassword(password))throw Error('Provide administrator DB URL, OWNER_EMAIL and a unique OWNER_PASSWORD of at least 16 characters that is not a common password.');
const db=new pg.Pool({connectionString});const client=await db.connect();
try{
  await client.query('BEGIN');
  for(const service of serviceCatalog){
    await client.query("INSERT INTO service_catalog(service_no,name_bn,name_en,category,readiness,reference_evidence) VALUES($1,$2,$3,$4,'operational_demo',$5) ON CONFLICT(service_no) DO UPDATE SET readiness='operational_demo'",[service.service_no,service.name_bn,service.name_en,service.category_en,service.evidence_file]);
    for(const schema of [getCatalogPreviewSchema(service.service_no),...allServiceSchemaVersions.filter(s=>s.serviceNo===service.service_no)]){
      const json=stableSchemaJson(schema),hash=createHash('sha256').update(json).digest('hex');
      const stored=(await client.query('SELECT schema_hash FROM service_versions WHERE service_no=$1 AND version=$2',[schema.serviceNo,schema.version])).rows[0];
      if(stored&&stored.schema_hash!==hash){
        // A-006: version 0 is the catalog PREVIEW row, regenerated from the catalog on every
        // release, so its hash legitimately changes. Refresh it in this transaction (the same
        // DISABLE/UPDATE/ENABLE pattern as reconcile migrations 054/057/058; the ALTERs roll back
        // with the transaction) — but ONLY while no application pins it. A referenced v0 row and
        // any v1+ mismatch are real drift and still fail closed.
        const pinned=schema.version===0&&(await client.query('SELECT 1 FROM applications WHERE service_no=$1 AND schema_version=0 LIMIT 1',[schema.serviceNo])).rowCount;
        if(schema.version!==0||pinned)throw Error(`Service ${schema.serviceNo} version ${schema.version} is immutable; publish a new schema version.`);
        await client.query('ALTER TABLE service_versions DISABLE TRIGGER immutable');
        await client.query('UPDATE service_versions SET schema_json=$3,schema_hash=$4 WHERE service_no=$1 AND version=$2',[schema.serviceNo,schema.version,json,hash]);
        await client.query('ALTER TABLE service_versions ENABLE TRIGGER immutable');
        console.log(`Refreshed catalog preview schema for service ${schema.serviceNo} (version 0, not pinned by any application).`);
        continue;
      }
      await client.query('INSERT INTO service_versions(service_no,version,schema_json,schema_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[schema.serviceNo,schema.version,json,hash]);
    }
  }
  await client.query("INSERT INTO subscription_plans(id,name,price_minor,currency,grant_credits,duration_days,rollover) VALUES('standard-monthly','Standard Monthly',0,'BDT',20,30,true) ON CONFLICT DO NOTHING");
  // A-013 (migration 083): on the single-role (cPanel) database this script is the
  // table owner and FORCE RLS applies, so the operator lookup and the new owner
  // account are declared explicitly (transaction-local).
  await client.query("SELECT set_config('astra.identity_lookup','on',true)");
  const ownerId=randomUUID();
  await client.query("SELECT set_config('astra.new_user_id',$1,true)",[ownerId]);
  const existing=(await client.query('SELECT platform_role FROM platform_users WHERE email=$1',[email.toLowerCase()])).rows[0];
  if(existing&&existing.platform_role!=='owner')throw Error('This email already belongs to another role. No privilege escalation performed.');
  await client.query("INSERT INTO platform_users(id,email,display_name,password_hash,platform_role) VALUES($3,$1,'Platform owner',$2,'owner') ON CONFLICT DO NOTHING",[email.toLowerCase(),hashPassword(password),ownerId]);
  // QA Fix 4 (L-2, 6 Dec 2026): seed the global certificate-fee keys as 0
  // (configured + free) when absent, so issuance is never blocked just
  // because the owner never saved fee settings. The owner raising fees
  // later overwrites these normally; existing values are never touched.
  const feeOwnerId=(await client.query('SELECT id FROM platform_users WHERE email=$1',[email.toLowerCase()])).rows[0]?.id;
  if(feeOwnerId){
    for(const key of ['certificate_fee_bn_minor','certificate_fee_en_minor']){
      const seeded=await client.query("INSERT INTO platform_settings(key,value,updated_by,updated_at) VALUES($1,'0',$2,now()) ON CONFLICT (key) DO NOTHING RETURNING key",[key,feeOwnerId]);
      if(seeded.rowCount)await client.query("INSERT INTO platform_setting_changes(key,value,reason,changed_by) VALUES($1,'0','initialize: seed configured-free certificate fee default (QA Fix 4)',$2)",[key,feeOwnerId]);
    }
  }
  // QA Fix 6 (C-5, 6 Dec 2026): stored application payloads held raw NIDs at
  // rest. New writes store cipher (protectPayloadIdentity); this rewrites
  // pre-fix rows. Payload versions are append-only, so the rewrite uses the
  // same DISABLE/UPDATE/ENABLE pattern as the v0 refresh above, per tenant
  // (FORCE RLS), inside this transaction. payload_hash is untouched (hash of
  // the logical plaintext payload). Idempotent: rewritten values start with
  // "enc:" and no longer match the candidate pattern.
  if(citizenDataAvailable()){
    const tenantRows=(await client.query('SELECT id FROM tenants')).rows;
    let rewritten=0;
    await client.query('ALTER TABLE application_payload_versions DISABLE TRIGGER immutable');
    for(const t of tenantRows){
      await client.query("SELECT set_config('astra.tenant_id',$1,true)",[t.id]);
      const candidates=(await client.query(`SELECT application_id,version,payload FROM application_payload_versions WHERE payload::text ~ '"(nid_number|nid_no|nid|warish_heir_nid|warish_info_nid|witness_nid|marriage_info_spouse_nid)"\\s*:\\s*"[0-9]'`)).rows;
      for(const row of candidates){
        const protectedPayload=protectPayloadIdentity(row.payload,t.id);
        if(JSON.stringify(protectedPayload)!==JSON.stringify(row.payload)){
          await client.query('UPDATE application_payload_versions SET payload=$1 WHERE tenant_id=$2 AND application_id=$3 AND version=$4',[JSON.stringify(protectedPayload),t.id,row.application_id,row.version]);
          rewritten++;
        }
      }
    }
    await client.query('ALTER TABLE application_payload_versions ENABLE TRIGGER immutable');
    console.log(`Payload identity rewrite: ${rewritten} version(s) protected.`);
  }else{
    console.log('Payload identity rewrite skipped: citizen-data key unavailable.');
  }
  await client.query('COMMIT');console.log('Published catalog and standard plan initialized; owner account available. Existing passwords preserved. No sample tenant/citizen accounts created.');
}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();await db.end();}

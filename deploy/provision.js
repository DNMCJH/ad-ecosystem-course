'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const dest=process.argv[2], digest=fs.readFileSync(process.argv[3],'utf8').trim();
if(!/^[a-f0-9]{64}$/.test(digest)) throw Error('Missing edit digest');
const random=()=>crypto.randomBytes(32).toString('hex');
const preview=process.argv[4]==='--preview';
const origin=preview?'http://127.0.0.1:15900':'https://projfit.top';
const prefix=origin+'/ad-demo/';
const internal=preview?'http://127.0.0.1:15902':'http://127.0.0.1:14102';
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const identity=random(),shop=random(),news=random(),social=random(),editKey=random();
const talent={ TALENT_AD_SITE_KEY:'talent_'+random().slice(0,18),TALENT_AD_SITE_SECRET:random() };
const env={
  BIND_HOST:'127.0.0.1', NODE_ENV:'production', NODE_NO_WARNINGS:'1',
  COURSE_DEMO:'5', COURSE_ANCHOR:String(Date.now()), COURSE_ORIGIN:origin,
  SHOP_URL:prefix+'shop',ADPLATFORM_URL:prefix+'platform',
  NEWS_URL:prefix+'news',SOCIAL_URL:prefix+'social',
  TALENT_DEMO_URL:origin+'/interview-demo',
};
const inputs={
 shop:{PORT:'14101',PUBLIC_PATH:'/ad-demo/shop',SHOP_SESSION_SECRET:random(),IDENTITY_SECRET:identity,
   SHOP_PARTNER_SECRET:shop,PLATFORM_INTERNAL_URL:internal,COURSE_EDIT_DIGEST:digest,
   TALENT_SIGNING_KEY:privateKey.export({format:'der',type:'pkcs8'}).toString('base64')},
 adplatform:{PORT:'14102',PUBLIC_PATH:'/ad-demo/platform',PLATFORM_SESSION_SECRET:random(),
   SHOP_CREDENTIAL:shop,NEWS_CREDENTIAL:news,SOCIAL_CREDENTIAL:social,...talent,TALENT_PUBLISHER_PASSWORD:'demo123'},
 news:{PORT:'14103',PUBLIC_PATH:'/ad-demo/news',NEWS_SITE_SECRET:news,IDENTITY_SECRET:identity,PLATFORM_INTERNAL_URL:internal},
 social:{PORT:'14104',PUBLIC_PATH:'/ad-demo/social',SOCIAL_SITE_SECRET:social,IDENTITY_SECRET:identity,PLATFORM_INTERNAL_URL:internal},
 talent:{PORT:'14105',...talent,TALENT_AD_PLATFORM_URL:internal,
   TALENT_SHOP_VERIFY_KEY:publicKey.export({format:'der',type:'spki'}).toString('base64')},
};
for(const [name,settings] of Object.entries(inputs)){
  const all={...env,COURSE_SITE:name,...settings};
  if(name!=='talent')all.COURSE_EDIT_KEY=editKey;
  fs.writeFileSync(path.join(dest,name+'.env'),Object.entries(all).map(([k,v])=>k+'='+v+'\n').join(''),{mode:0o600,flag:'wx'});
}

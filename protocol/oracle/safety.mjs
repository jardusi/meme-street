export function unsafe(q,state,reverse,now=Date.now()){
  if(!q||q.state!=='ready'||!Number.isFinite(q.checkedAt)||q.checkedAt>now||now-q.checkedAt>=45000)return true;
  try{
    const raw=BigInt(q.spot);
    if(raw<=0n)return true;
    const spot=reverse?10n**36n/raw:raw;
    return spot<=0n;
  }catch{return true}
}

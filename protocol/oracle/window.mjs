export function average(points,seconds=300){
  if(!points.length)throw Error('Empty window');
  const end=points.at(-1).time,start=end-seconds;
  if(points[0].time>start)throw Error('Collecting window');
  let sum=0n;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(b.time<=a.time||b.time-a.time>45||a.price<=0n||b.price<=0n)throw Error('Invalid observation or coverage gap');
    sum+=a.price*BigInt(Math.max(0,b.time-Math.max(start,a.time)));
  }
  return sum/BigInt(seconds);
}

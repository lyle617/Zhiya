const clean=s=>s.normalize('NFKC').replace(/\s+/g,'').trim()
export function arithmetic(stem) {
  const match=/^(?:计算:?)?(\d{1,4})([+＋−－×÷*/-])(\d{1,4})(?:=[□_?]*)?$/.exec(clean(stem))
  if(!match)return null
  const a=Number(match[1]),b=Number(match[3])
  let value
  switch(match[2]){
    case '+': value=a+b; break
    case '−': case '-':value=a-b;break
    case '×': case '*':value=a*b;break
    default:value=a/b
  }
  return {a,b,op:match[2],value}
}

export function receiptDifferences(expected:unknown,actual:unknown,path=''):string[]{
  if(expected===null||typeof expected!=='object'){
    if(expected===actual||typeof expected==='number'&&typeof actual==='string'&&actual.trim()!==''&&expected===Number(actual))return [];
    if(/(?:start|end)_time$/.test(path)&&typeof expected==='string'&&typeof actual==='string'&&Number.isFinite(Date.parse(expected))&&Date.parse(expected)===Date.parse(actual))return [];
    return [path||'/'];
  }
  if(!actual||typeof actual!=='object'||Array.isArray(expected)!==Array.isArray(actual))return [path||'/'];
  if(Array.isArray(expected)&&expected.length!==(actual as unknown[]).length)return [path||'/'];
  return Object.entries(expected).flatMap(([key,value])=>receiptDifferences(value,(actual as Record<string,unknown>)[key],path+'/'+key));
}

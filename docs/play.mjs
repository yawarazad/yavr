import {execute} from './yavr.mjs'
const examples=["fn passes(score: Int) -> Bool {\n    return score >= 40\n}\n\ntest \"40 passes\" {\n    assert passes(40)\n}\ntest \"39 fails\" {\n    assert not passes(39)\n}\n", "fn main() -> Unit uses {ConsoleWrite} {\n    print(\"Hello, YAVR!\")\n}\n", "fn total(values: List<Int>) -> Int {\n    var n = 0\n    for value in values {\n        n = n + value\n    }\n    return n\n}\n\ntest \"sum\" {\n    assert total([]) == 0\n    assert total([1, 2, 3]) == 6\n}\n"]
const el=s=>document.querySelector(s)
function reset(){
 el('textarea').value=examples[el('select').selectedIndex]
 el('#run').textContent=el('select').selectedIndex===1?'▶ Run':'▶ Run tests'
 el('pre').textContent='Ready to run.'
 el('pre').className=''
}
el('#reset').onclick=el('select').onchange=reset
el('#run').onclick=()=>{
 const out=el('pre')
 out.className=''
 try{out.textContent=execute(el('textarea').value,el('select').selectedIndex===1?'run':'test')||'Finished.'}
 catch(e){out.className='bad';out.textContent=e.code==='T001'?e.message:(e.code||'Error')+' · line '+(e.line||1)+' · '+e.message}
}
reset()

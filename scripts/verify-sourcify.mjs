import { readFileSync, existsSync } from "fs";
import { dirname, resolve, join } from "path";
import solc from "solc";
const address=process.env.PRYVA_ADDRESS || "0xa0D88c87CddFA9f6C631196E1f065F274a750Fba";
const sources={};
function resolveImport(imp, fromDir){
  const cands=[];
  if(imp.startsWith(".")) cands.push(resolve(fromDir,imp));
  cands.push(resolve("node_modules",imp), resolve("node_modules/@fhevm/solidity",imp), resolve("node_modules/@openzeppelin/confidential-contracts",imp), resolve("contracts",imp));
  for(const c of cands) if(existsSync(c)) return c;
  throw new Error("not found "+imp+" from "+fromDir);
}
function add(key, full){
  if(sources[key]) return;
  const content=readFileSync(full,"utf8");
  sources[key]={content};
  for(const m of content.matchAll(/import\s+(?:[^"']*from\s+)?["']([^"']+)["']/g)){
    const imp=m[1]; const full2=resolveImport(imp, dirname(full));
    // key as solc sees it: relative imports resolved against key dir
    let key2;
    if(imp.startsWith(".")){
      const parts=key.split("/").slice(0,-1);
      for(const seg of imp.split("/")){ if(seg==="..") parts.pop(); else if(seg!==".") parts.push(seg); }
      key2=parts.join("/");
    } else key2=imp;
    add(key2, full2);
  }
}
add("contracts/PryvaPay.sol", resolve("contracts/PryvaPay.sol"));
console.log(Object.keys(sources).length,"sources");
const std={language:"Solidity",sources,settings:{optimizer:{enabled:true,runs:200},evmVersion:"cancun",outputSelection:{"*":{"*":["abi","evm.bytecode.object","evm.deployedBytecode.object"]}}}};
const version=process.env.SOLC_VERSION || solc.version().replace(".Emscripten.clang","");
console.log("compiler",solc.version());
const res=await fetch(`https://sourcify.dev/server/v2/verify/97/${address}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({stdJsonInput:std,compilerVersion:version,contractIdentifier:"contracts/PryvaPay.sol:PryvaPay"})});
console.log(res.status, await res.text());

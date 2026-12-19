import solc from "solc";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { dirname, resolve } from "path";

const source = readFileSync("contracts/PryvaPay.sol", "utf8");
const input = {
  language: "Solidity",
  sources: { "contracts/PryvaPay.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "cancun",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};
function findImports(path) {
  try {
    const candidates = [
      resolve("node_modules", path),
      resolve("node_modules/@fhevm/solidity", path),
      resolve("node_modules/@openzeppelin/confidential-contracts", path),
      resolve("contracts", path),
    ];
    for (const full of candidates) {
      try { return { contents: readFileSync(full, "utf8") }; } catch {}
    }
    throw new Error("not found");
  } catch (e) {
    return { error: `not found: ${path}` };
  }
}
const out = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
let failed = false;
for (const err of out.errors || []) {
  console.log(err.severity.toUpperCase(), err.formattedMessage.trim());
  if (err.severity === "error") failed = true;
}
if (failed) process.exit(1);
const c = out.contracts["contracts/PryvaPay.sol"].PryvaPay;
mkdirSync("artifacts", { recursive: true });
writeFileSync("artifacts/PryvaPay.json", JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2));
console.log("compiled PryvaPay, bytecode bytes:", c.evm.bytecode.object.length / 2, "deployed bytes:", c.evm.deployedBytecode.object.length / 2);

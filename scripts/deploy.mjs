// Deploy PryvaPay to BSC testnet (chain 97). Needs tBNB in .deployer.json wallet.
// Usage: npm run compile && npm run deploy:bsc-testnet
import { ethers } from "ethers";
import { readFileSync } from "fs";

const RPC = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-dataseed.bnbchain.org";
const C_USDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78"; // Zama official BSC testnet cUSDCMock

const { privateKey } = JSON.parse(readFileSync(".deployer.json", "utf8"));
const artifact = JSON.parse(readFileSync("artifacts/PryvaPay.json", "utf8"));
const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(privateKey, provider);
const balance = await provider.getBalance(wallet.address);
console.log("deployer", wallet.address, "tBNB", ethers.formatEther(balance));
if (balance === 0n) throw new Error("No tBNB. Claim from https://www.bnbchain.org/en/testnet-faucet first.");
const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
const contract = await factory.deploy(C_USDC_MOCK);
await contract.waitForDeployment();
console.log("PryvaPay deployed:", await contract.getAddress());
console.log("Explorer: https://testnet.bscscan.com/address/" + (await contract.getAddress()));

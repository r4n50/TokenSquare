import { randomUUID } from "node:crypto";
import http from "node:http";
import { readFileSync } from "node:fs";
import ganache from "ganache";
import { compile } from "./compile.mjs";
import { ContractFactory, JsonRpcProvider, parseUnits } from "ethers";

const benchmark = process.argv.includes("--benchmark");
const chainId = 31337;
const host = "127.0.0.1";
const rpcPort = Number(process.env.TS_RPC_PORT ?? 8545);
const webPort = Number(process.env.TS_WEB_PORT ?? 3000);
const rpcUrl = `http://${host}:${rpcPort}`;

const contracts = compile();
const chain = ganache.server({
  chain: { chainId, networkId: chainId, hardfork: "shanghai" },
  wallet: { deterministic: true, totalAccounts: 3 },
  miner: { blockTime: benchmark ? 0 : 1 },
  logging: { quiet: true },
});
await chain.listen(rpcPort, host);
const provider = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true, cacheTimeout: -1 });

try {
  const issuer = await provider.getSigner(0);
  async function deploy(name, ...args) {
    const artifact = contracts[name];
    const factory = new ContractFactory(artifact.abi, artifact.evm.bytecode.object, issuer);
    return (await factory.deploy(...args)).waitForDeployment();
  }

  const titles = await deploy("DemoToken", "Titoli TokenSquare", "TIT", parseUnits("100000"));
  const credits = await deploy("DemoToken", "Crediti TokenSquare", "CRD", parseUnits("1000000"));
  const market = await deploy("Marketplace", await titles.getAddress(), await credits.getAddress());

  async function describe(contract, artifact) {
    return { address: await contract.getAddress(), abi: contracts[artifact].abi };
  }

  if (benchmark) {
    console.log("Preparazione RNF-06, attendere la creazione di 100 offerte...");
    const seller = await provider.getSigner(1);
    await (await titles.transfer(await seller.getAddress(), parseUnits("100"))).wait();
    const deadline = (await provider.getBlock("latest")).timestamp + 86400;
    for (let i=0; i<100; i++) {
      await (await market.connect(seller).publish(parseUnits("1"), parseUnits("20"), deadline, false, {gasLimit:400000})).wait();
    }
  }
  const accounts = Object.entries(chain.provider.getInitialAccounts());
  const config = {
    benchmark, chainId, rpcUrl, instance: randomUUID(), issuer: await issuer.getAddress(),
    titles: await describe(titles, "DemoToken"),
    credits: await describe(credits, "DemoToken"),
    market: await describe(market, "Marketplace"),
    participants: accounts.map(([address]) => address),
  };

  const responses = new Map([
    ["/", ["text/html; charset=utf-8", "../web/index.html"]],
    ["/style.css", ["text/css; charset=utf-8", "../web/style.css"]],
    ["/app.js", ["text/javascript; charset=utf-8", "../web/app.js"]],
    ["/ethers.js", ["text/javascript; charset=utf-8", "../node_modules/ethers/dist/ethers.min.js"]],
  ].map(([route, [type, file]]) => [route, [type, readFileSync(new URL(file, import.meta.url))]]));
  responses.set("/config.json", ["application/json", JSON.stringify(config)]);

  const web = http.createServer((req, res) => {
    const path = req.url?.split("?")[0];
    const response = responses.get(path);
    if (!response || !["GET", "HEAD"].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const [type, content] = response;
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'self'; connect-src 'self' ${rpcUrl}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
    });
    res.end(req.method === "HEAD" ? undefined : content);
  });
  await new Promise((resolve, reject) => {
    web.once("error", reject);
    web.listen(webPort, host, resolve);
  });
  console.log(`TokenSquare: http://${host}:${webPort}\nRPC: ${rpcUrl}, ID rete ${chainId}`);
  console.log("\nAccount Ganache per la dimostrazione locale:");
  accounts.forEach(([address, info], index) => {
    const role = ["Emittente", "Venditore", "Acquirente"][index];
    console.log(`${role}: ${address}`);
    if (process.argv.includes("--show-demo-keys") && !benchmark) {
      console.log(`Chiave privata di laboratorio pubblicamente nota: ${info.secretKey}`);
    }
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, async () => {
      web.close();
      provider.destroy();
      await chain.close();
    });
  }
} catch (error) {
  provider.destroy();
  await chain.close();
  throw error;
}

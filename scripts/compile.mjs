import { readFileSync } from "node:fs";
import solc from "solc";

export function compile(testMode = false) {
  const sources = {
    "TokenSquare.sol": {
      content: readFileSync(new URL("../contracts/TokenSquare.sol", import.meta.url), "utf8"),
    },
  };
  if (testMode) sources["FailingTitle.sol"] = {
    content: readFileSync(new URL("../tests/FailingTitle.sol", import.meta.url), "utf8")
  };
  const input = {
    language: "Solidity",
    sources,
    settings: {
      evmVersion: "shanghai",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const result = JSON.parse(solc.compile(JSON.stringify(input), {
    import(path) {
      if (!path.startsWith("@openzeppelin/contracts/") || path.split("/").includes("..")) {
        return { error: "Import non previsto" };
      }
      return { contents: readFileSync(new URL(`../node_modules/${path}`, import.meta.url), "utf8") };
    },
  }));
  const errors = (result.errors ?? []).filter(entry => entry.severity === "error");
  if (errors.length) throw new Error(errors.map(entry => entry.formattedMessage).join("\n"));
  return { ...result.contracts["TokenSquare.sol"], ...result.contracts["FailingTitle.sol"] };
}

import {
  BrowserProvider, Contract, JsonRpcProvider, MaxUint256, formatUnits,
  getAddress, isError, parseUnits,
} from "/ethers.js";

const el = id => document.getElementById(id);
const unit = 10n ** 18n;
const pageSize = 20;
const number = value => formatUnits(value, 18).replace(/\.0$/, "").replace(".", ",");
const date = value => new Date(Number(value) * 1000).toLocaleString("it-IT");
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const amount = value => {
  const clean = value.trim().replace(",", ".");
  if (!/^\d{1,78}(\.\d{1,18})?$/.test(clean)) throw new Error("Inserisci un importo positivo con al massimo 18 decimali.");
  const result = parseUnits(clean);
  if (result <= 0n || result > MaxUint256) throw new Error("Importo fuori intervallo.");
  return result;
};

const descriptions = {
  escrow: "I titoli sono riservati nel contratto fino all'acquisto, all'annullamento o al recupero del deposito.",
  open: "I titoli restano nel wallet. L'acquisto può fallire se saldo o autorizzazione del venditore cambiano.",
};
const contractMessages = {
  InvalidTerms: "Quantità, prezzo o scadenza non validi.",
  UnknownOffer: "Offerta inesistente.",
  NotOpen: "L'offerta è già chiusa.",
  Expired: "L'offerta è scaduta.",
  SelfPurchase: "Non puoi acquistare il tuo lotto.",
  NotSeller: "L'operazione è riservata al venditore.",
  NoRecoverableDeposit: "Non è presente un deposito da recuperare dopo la scadenza.",
  InsufficientBalance: "Saldo insufficiente per eseguire l'operazione.",
  InsufficientAllowance: "Manca un'autorizzazione sufficiente.",
  ERC20InsufficientBalance: "Saldo insufficiente per trasferire il token.",
  ERC20InsufficientAllowance: "L'autorizzazione del token è insufficiente.",
  ERC20InvalidReceiver: "L'indirizzo destinatario non è valido.",
};

async function initialize() {
  const response = await fetch("/config.json");
  if (!response.ok) throw new Error("Configurazione del mercato non disponibile.");
  const config = await response.json();
  const provider = new JsonRpcProvider(config.rpcUrl, config.chainId, {
    staticNetwork: true, cacheTimeout: -1,
  });
  const contract = key => new Contract(config[key].address, config[key].abi, provider);
  const market = contract("market");
  const titles = contract("titles");
  const credits = contract("credits");
  const injected = window.ethereum;
  const wallet = injected && new BrowserProvider(injected, "any");
  const review = el("review");
  const storageKey = `tokensquare:${config.instance}:pending`;

  let account = null;
  let chainId = null;
  let walletVersion = 0;
  let pending = null;
  let busy = false;
  let reviewVersion = 0;
  let onSign = null;
  let offset = 0;
  let refreshVersion = 0;
  let blockTime = 0n;

  function status(message, hash = "") {
    el("operation").textContent = message;
    el("hash").textContent = hash;
  }

  function store(hash) {
    pending = hash || null;
    try {
      if (hash) sessionStorage.setItem(storageKey, hash);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The current page retains the hash when session storage is disabled.
    }
  }

  try {
    pending = sessionStorage.getItem(storageKey);
  } catch {
    // Session storage is optional.
  }
  if (pending) status("Esito da verificare. Ricerca della ricevuta in corso.", pending);

  const authorized = () => Boolean(account && chainId === BigInt(config.chainId));
  const orderEnabled = () => authorized() && !busy && !pending;

  function showWallet() {
    el("wallet").textContent = !account
      ? (injected ? "Wallet scollegato" : "Wallet compatibile con Ethereum non rilevato")
      : `${account} · ${authorized() ? "Rete TokenSquare locale" : `Rete ${chainId} · seleziona la rete locale`}`;
    el("connect").disabled = !injected || busy;
    el("network").hidden = !account || authorized();
    el("network").disabled = busy;
    el("prepare-publish").disabled = !orderEnabled();
    el("prepare-distribution").disabled = !orderEnabled();
    el("distribution-panel").hidden = !authorized() || !same(account, config.issuer);
    for (const button of el("offers").querySelectorAll("button")) button.disabled = !orderEnabled();
  }

  async function syncWallet() {
    if (!injected) return;
    const version = ++walletVersion;
    try {
      const [accounts, chain] = await Promise.all([
        injected.request({ method: "eth_accounts" }),
        injected.request({ method: "eth_chainId" }),
      ]);
      if (version !== walletVersion) return;
      account = accounts[0] ? getAddress(accounts[0]) : null;
      chainId = BigInt(chain);
    } catch {
      if (version !== walletVersion) return;
      account = null;
      chainId = null;
      status("Lettura del wallet non disponibile.");
    }
    showWallet();
  }

  function errorMessage(error) {
    if (isError(error, "ACTION_REJECTED") || Number(error.code) === 4001) return "Firma o richiesta rifiutata nel wallet.";
    if (error.reason) return error.reason;
    for (const data of [error.data, error.info?.error?.data?.result, error.info?.error?.data]) {
      if (typeof data !== "string") continue;
      for (const instance of [market, titles]) {
        try {
          const custom = instance.interface.parseError(data);
          if (contractMessages[custom?.name]) return contractMessages[custom.name];
        } catch {
          // A revert may originate in a different contract.
        }
      }
    }
    if (isError(error, "CALL_EXCEPTION")) return "La rete ha rifiutato l'operazione. Controlla saldo, autorizzazioni e stato dell'offerta.";
    if (error.code === undefined && error.message) return error.message;
    return "Collegamento o richiesta non riusciti. Verifica nodo e wallet.";
  }

  el("connect").onclick = async () => {
    try {
      await injected.request({ method: "eth_requestAccounts" });
      await syncWallet();
      await refresh();
    } catch (error) {
      status(errorMessage(error));
    }
  };

  el("network").onclick = async () => {
    const id = `0x${config.chainId.toString(16)}`;
    try {
      try {
        await injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: id }] });
      } catch (error) {
        if (error.code !== 4902) throw error;
        await injected.request({ method: "wallet_addEthereumChain", params: [{
          chainId: id,
          chainName: "TokenSquare locale",
          rpcUrls: [config.rpcUrl],
          nativeCurrency: { name: "Ether di prova", symbol: "ETH", decimals: 18 },
        }] });
        await injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: id }] });
      }
      await syncWallet();
      await refresh();
    } catch (error) {
      status(`${errorMessage(error)} Puoi aggiungere la rete locale dalle impostazioni del wallet.`);
    }
  };

  for (const event of ["accountsChanged", "chainChanged", "disconnect"]) {
    injected?.on?.(event, async () => {
      if (review.open) review.close();
      await syncWallet();
      await refresh(true);
    });
  }

  async function reconcile() {
    const hash = pending;
    if (!hash) return;
    try {
      const receipt = await provider.getTransactionReceipt(hash);
      if (pending !== hash) return;
      if (!receipt) {
        status("Transazione inviata. Ricevuta ancora da verificare.", hash);
        return;
      }
      store(null);
      status(
        receipt.status === 1
          ? `Transazione inclusa con successo. Gas utilizzato: ${receipt.gasUsed}.`
          : "Transazione inclusa con errore. Gli effetti applicativi sono stati annullati.",
        hash,
      );
    } catch {
      if (pending === hash) status("Esito incerto. Ricevuta non disponibile al momento.", hash);
    }
  }

  function stateText(offer, timestamp) {
    if (offer.state === 1n) return "Eseguita";
    if (offer.state === 2n) return "Annullata";
    if (offer.state === 3n) return "Scaduta · deposito recuperato";
    return offer.deadline <= timestamp ? "Scaduta" : "Aperta";
  }

  function renderOffer(offer, timestamp, buyer, allowWrites) {
    const fragment = el("offer-template").content.cloneNode(true);
    const active = offer.state === 0n;
    const expired = offer.deadline <= timestamp;
    const owner = Boolean(buyer && same(buyer, offer.seller));
    const values = {
      id: `Lotto #${offer.id}`, state: stateText(offer, timestamp), seller: offer.seller,
      mode: offer.escrow ? "Con deposito" : "Senza deposito", quantity: `${number(offer.quantity)} TIT`,
      price: `${number(offer.unitPrice)} CRD`, total: `${number(offer.total)} CRD`,
      deadline: date(offer.deadline),
    };
    for (const [key, value] of Object.entries(values)) {
      fragment.querySelector(`[data-field="${key}"]`).textContent = value;
    }
    const actions = fragment.querySelector(".actions");
    function action(text, handler, key, method, secondary = false) {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = text;
      control.disabled = !allowWrites;
      control.dataset.action = `${offer.id}-${key}`;
      if (secondary) control.className = "secondary";
      control.onclick = () => attempt(() => handler(offer, method));
      actions.append(control);
    }
    if (active && !expired) {
      if (!owner) {
        action("Acquista", buy, "buy");
      } else {
        action("Annulla", manage, "cancel", "cancel", true);
        if (!offer.escrow) action("Autorizza titoli", authorizeOffer, "approve", undefined, true);
      }
    }
    if (active && expired && owner && offer.escrow) action("Recupera deposito", manage, "recover", "recover");
    return fragment;
  }

  async function refresh(preserveFocus = true) {
    const version = ++refreshVersion;
    const selected = account;
    const readOffset = offset;
    const receipt = reconcile();
    await Promise.all([
      (async () => {
        try {
          const [offers, count, timestamp] = await market.page(readOffset, pageSize);
          if (version !== refreshVersion) return;
          blockTime = timestamp;
          const previousFocus = preserveFocus ? document.activeElement?.dataset?.action : null;
          const rows = offers.map(offer => renderOffer(offer, timestamp, selected, orderEnabled()));
          el("offers").replaceChildren(...rows);
          if (previousFocus) el("offers").querySelector(`[data-action="${previousFocus}"]`)?.focus();
          el("previous").disabled = offset === 0;
          el("next").disabled = BigInt(offset + pageSize) >= count;
          el("page").textContent = count ? `Pagina ${Math.floor(offset / pageSize) + 1}` : "";
          el("market-status").textContent = count
            ? `${count} offert${count === 1n ? "a" : "e"}`
            : "Non ci sono ancora offerte.";
        } catch {
          if (version !== refreshVersion) return;
          el("offers").replaceChildren();
          el("market-status").textContent = "Offerte indisponibili. Verifica che il nodo locale sia in esecuzione.";
          el("previous").disabled = el("next").disabled = true;
        }
      })(),
      (async () => {
        let balances = ["—", "—"];
        try {
          if (selected) {
            const values = await Promise.all([titles.balanceOf(selected), credits.balanceOf(selected)]);
            balances = values.map(number);
          }
        } catch {
          balances = ["Non disponibile", "Non disponibile"];
        }
        if (version === refreshVersion) {
          el("tit-balance").textContent = balances[0];
          el("crd-balance").textContent = balances[1];
        }
      })(),
      receipt,
    ]);
    if (version === refreshVersion) showWallet();
  }

  el("refresh").onclick = () => refresh();
  function turnPage(step) {
    el("previous").disabled = el("next").disabled = true;
    offset = Math.max(0, offset + step);
    refresh();
  }
  el("previous").onclick = () => turnPage(-pageSize);
  el("next").onclick = () => turnPage(pageSize);

  function attempt(operation) {
    return Promise.resolve().then(operation).catch(error => {
      status(errorMessage(error));
      el("operation").focus();
    });
  }

  function showReview(title, details) {
    ++reviewVersion;
    onSign = null;
    el("review-title").textContent = title;
    el("review-details").textContent = details;
    el("review-error").textContent = "";
    el("review-gas").textContent = "";
    el("review-sign").disabled = true;
    if (!review.open) review.showModal();
  }

  review.addEventListener("close", () => { ++reviewVersion; onSign = null; });
  el("review-cancel").onclick = () => review.close();
  el("review-sign").onclick = () => onSign?.();

  function requireWallet() {
    if (!orderEnabled()) throw new Error("Collega il wallet alla rete locale e attendi l'esito di eventuali transazioni in corso.");
    return account;
  }

  async function prepare(title, details, callback, sender = requireWallet()) {
    if (!same(sender, requireWallet())) throw new Error("Il wallet è cambiato. Riapri il riepilogo.");
    const context = walletVersion;
    showReview(title, details);
    const version = reviewVersion;
    el("review-gas").textContent = "Stima del gas in corso…";
    let operation;
    let gas;
    try {
      operation = await callback(sender);
      if (operation.details && version === reviewVersion) el("review-details").textContent = operation.details;
      gas = await operation.method.estimateGas(...operation.args, { from: sender });
    } catch (error) {
      if (version === reviewVersion) {
        el("review-error").textContent = errorMessage(error);
        el("review-gas").textContent = "Stima del gas non disponibile.";
      }
      return;
    }
    const fee = await provider.getFeeData().then(item => item.gasPrice).catch(() => null);
    if (version !== reviewVersion) return;
    el("review-gas").textContent = fee == null
      ? `Gas stimato: ${gas} unità. Controvalore non disponibile.`
      : `Gas stimato: ${gas} unità (circa ${number(gas * fee)} ETH di prova).`;
    el("review-sign").disabled = false;
    onSign = async () => {
      if (busy) return;
      busy = true;
      showWallet();
      review.close();
      status("In attesa di firma nel wallet.");
      try {
        if (context !== walletVersion || !authorized() || !same(account, sender)) {
          throw new Error("Account o rete cambiati. Riapri il riepilogo.");
        }
        const signer = await wallet.getSigner(sender);
        if (BigInt(await injected.request({ method: "eth_chainId" })) !== BigInt(config.chainId)) {
          throw new Error("La rete selezionata nel wallet è cambiata.");
        }
        const signedContract = operation.contract.connect(signer);
        const tx = await signedContract.getFunction(operation.methodName)(...operation.args);
        store(tx.hash);
        status("Transazione inviata. In attesa della ricevuta.", tx.hash);
      } catch (error) {
        status(errorMessage(error));
      } finally {
        busy = false;
        showWallet();
        await refresh();
      }
    };
  }

  function call(instance, methodName, args, details) {
    return { contract: instance, methodName, method: instance.getFunction(methodName), args, details };
  }

  function approve(instance, symbol, required, nextStep, sender) {
    const details = `Token: ${symbol} (${instance.target})\nContratto autorizzato: ${market.target}\nImporto richiesto: ${number(required)} ${symbol}.\n${nextStep}`;
    return prepare("Autorizza token", details, async () => call(instance, "approve", [market.target, required]), sender);
  }

  function buy(offer) {
    return attempt(async () => {
      const sender = requireWallet();
      // Evita una firma per i crediti se il lotto risulta già indisponibile.
      // Il controllo definitivo resta nel contratto al momento dell'acquisto.
      const current = await market.getOffer(offer.id);
      if (current.state !== 0n || current.deadline <= blockTime) throw new Error("Lotto chiuso o scaduto. Aggiorna il mercato.");
      if (await credits.balanceOf(sender) < offer.total) throw new Error("Crediti insufficienti per questo lotto.");
      if (!current.escrow) {
        const [balance, allowed] = await Promise.all([
          titles.balanceOf(current.seller), titles.allowance(current.seller, market.target)
        ]);
        if (balance < current.quantity) throw new Error("Il venditore non dispone più dei titoli necessari.");
        if (allowed < current.quantity) throw new Error("Il venditore deve autorizzare il mercato a trasferire i titoli.");
      }
      if (await credits.allowance(sender, market.target) < offer.total) {
        return approve(credits, "CRD", offer.total, "Dopo la conferma, seleziona di nuovo Acquista.", sender);
      }
      const details = `Lotto #${offer.id}: ${number(offer.quantity)} TIT per ${number(offer.total)} CRD.\n${descriptions[offer.escrow ? "escrow" : "open"]}`;
      return prepare("Acquista lotto", details, async () => call(market, "buy", [offer.id]), sender);
    });
  }

  function manage(offer, method) {
    const recover = method === "recover";
    const title = recover ? "Recupera deposito" : "Annulla offerta";
    return prepare(title, `Lotto #${offer.id}.${offer.escrow ? ` Restituzione di ${number(offer.quantity)} TIT al venditore.` : ""}`,
      async () => call(market, method, [offer.id]));
  }

  function authorizeOffer(offer) {
    return approve(titles, "TIT", offer.quantity, "L'importo sostituisce la precedente autorizzazione ed è condiviso con le altre offerte senza deposito.");
  }

  function publishingTerms() {
    const quantity = amount(el("quantity").value);
    const price = amount(el("price").value);
    const raw = quantity * price;
    if (raw % unit !== 0n || raw / unit > MaxUint256) {
      throw new Error("Il totale non è rappresentabile esattamente in unità minime di CRD.");
    }
    return { quantity, price, total: raw / unit, escrow: el("mode").value === "escrow" };
  }

  function showTotal() {
    el("mode-info").textContent = descriptions[el("mode").value];
    try {
      el("total").textContent = `${number(publishingTerms().total)} CRD`;
    } catch {
      el("total").textContent = "—";
    }
  }
  el("publish").addEventListener("input", showTotal);

  el("publish").onsubmit = event => {
    event.preventDefault();
    attempt(async () => {
      const sender = requireWallet();
      const { quantity, price, total, escrow } = publishingTerms();
      const rawDeadline = Date.parse(el("deadline").value);
      if (!Number.isFinite(rawDeadline) || rawDeadline <= 0 || BigInt(Math.floor(rawDeadline / 1000)) <= blockTime) {
        throw new Error("Inserisci una scadenza successiva al tempo del blocco.");
      }
      const deadline = BigInt(Math.floor(rawDeadline / 1000));
      let details = `${number(quantity)} TIT × ${number(price)} CRD = ${number(total)} CRD.\nScadenza: ${date(deadline)}.\n${descriptions[escrow ? "escrow" : "open"]}`;
      if (!escrow) {
        const [balance, allowed] = await Promise.all([
          titles.balanceOf(sender), titles.allowance(sender, market.target)
        ]);
        if (balance < quantity || allowed < quantity) {
          const missing = [balance < quantity && "saldo TIT", allowed < quantity && "autorizzazione TIT"].filter(Boolean);
          details += "\nAttenzione. Requisiti mancanti: " + missing.join(", ") +
            ". Puoi pubblicare, ma prima della vendita dovrai ripristinare la disponibilità.";
        }
      }
      if (escrow && await titles.allowance(sender, market.target) < quantity) {
        return approve(titles, "TIT", quantity, `${details}\nDopo la conferma, seleziona di nuovo Rivedi pubblicazione.`, sender);
      }
      return prepare("Pubblica offerta", details, async () => call(market, "publish", [quantity, price, deadline, escrow]), sender);
    });
  };

  el("distribution").onsubmit = event => {
    event.preventDefault();
    attempt(() => {
      const sender = requireWallet();
      if (!same(sender, config.issuer)) throw new Error("La distribuzione iniziale è riservata all'emittente.");
      const destination = getAddress(el("recipient").value.trim());
      const quantity = amount(el("amount").value);
      const isTitle = el("token").value === "titles";
      return prepare("Trasferisci token", `${number(quantity)} ${isTitle ? "TIT" : "CRD"} a ${destination}.`,
        async () => call(isTitle ? titles : credits, "transfer", [destination, quantity]));
    });
  };

  for (const address of config.participants) {
    const option = document.createElement("option");
    option.value = address;
    el("participants").append(option);
  }
  el("startup").hidden = true;
  el("workspace").hidden = false;
  showTotal();
  showWallet();
  await syncWallet();
  await refresh();
  if (config.benchmark) {
    // Solo nella sessione dedicata. Misura il caricamento della prima pagina
    // con sessione attiva, dal refresh fino al rendering in due frame.
    el("refresh").textContent = "Avvia RNF-06";
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    el("refresh").onclick = () => attempt(async () => {
      requireWallet();
      const session = walletVersion;
      busy = true;
      showWallet();
      el("refresh").disabled = true;
      offset = 0;
      const times = [];
      try {
        for (let i=0;i<100;i++) {
          status(`RNF-06 in corso, caricamento ${i+1}/100. Mantieni la scheda in primo piano.`);
          const start = performance.now();
          await refresh(false);
          await frame();
          await frame();
          if (session !== walletVersion || offset !== 0 || document.hidden ||
              el("market-status").textContent !== "100 offerte" ||
              el("offers").children.length !== pageSize ||
              el("tit-balance").textContent === "Non disponibile") {
            throw new Error("Prova interrotta. Verifica sessione, pagina e numero di offerte.");
          }
          times.push(performance.now()-start);
        }
        const sorted = [...times].sort((a,b)=>a-b);
        const ok = times.filter(ms=>ms<=2000).length;
        status(`RNF-06 ${ok>=95?"superato":"non superato"} · ${ok}/100 entro 2 s · media ${(times.reduce((a,b)=>a+b)/100).toFixed(1)} ms · P95 ${sorted[94].toFixed(1)} ms · max ${sorted[99].toFixed(1)} ms`);
        console.log("RNF-06 (ms)", JSON.stringify(times));
      } finally {
        busy = false;
        showWallet();
        el("refresh").disabled = false;
      }
    });
  } else {
    setInterval(() => refresh(), 5000);
  }
}

initialize().catch(() => {
  el("startup").textContent = "Avvio non riuscito. Avvia il progetto con npm start e ricarica la pagina.";
});

import assert from "node:assert/strict";
import ganache from "ganache";
import { BrowserProvider, ContractFactory, parseUnits as u } from "ethers";
import { compile } from "./compile.mjs";

// Rete separata dalla demo, ricreata a ogni esecuzione.
const artifacts = compile(true);
const chain = ganache.provider({
  chain: {chainId:31337, hardfork:"shanghai"},
  wallet: {deterministic:true, totalAccounts:3}, logging:{quiet:true}
});
const rpc = new BrowserProvider(chain, undefined, {cacheTimeout:-1});
let count = 0;
const pass = label => console.log("OK", ++count, label);
const send = async request => (await request).wait();
try {
  const [issuer,seller,buyer] = await Promise.all([0,1,2].map(i=>rpc.getSigner(i)));
  async function deploy(name,...args) {
    const a=artifacts[name];
    const factory=new ContractFactory(a.abi,a.evm.bytecode.object,issuer);
    return (await factory.deploy(...args)).waitForDeployment();
  }
  const tit=await deploy("DemoToken","Titoli TokenSquare","TIT",u("100000"));
  const crd=await deploy("DemoToken","Crediti TokenSquare","CRD",u("1000000"));
  const market=await deploy("Marketplace",tit.target,crd.target);
  const s=market.connect(seller), b=market.connect(buyer);
  const S=seller.address, B=buyer.address, M=market.target;
  const approveT=q=>send(tit.connect(seller).approve(M,u(q)));
  const approveC=q=>send(crd.connect(buyer).approve(M,u(q)));
  const balances=()=>Promise.all([tit.balanceOf(S),tit.balanceOf(B),tit.balanceOf(M),crd.balanceOf(S),crd.balanceOf(B)]);
  const state=async id=>(await market.getOffer(id)).state;
  const now=async ()=>(await rpc.getBlock("latest")).timestamp;
  const end=await now()+3600;
  const publish=(escrow,deadline=end)=>send(s.publish(u("10"),u("20"),deadline,escrow));
  async function reject(request,name) {
    await assert.rejects(request,e=>e.code==="CALL_EXCEPTION" && e.revert?.name===name);
  }
  await send(tit.transfer(S,u("100")));
  await send(crd.transfer(B,u("1000")));
  assert.deepEqual(await balances(),[u("100"),0n,0n,0n,u("1000")]);
  pass("Distribuzione iniziale");
  await reject(s.publish.staticCall(1n,1n,end,false),"InvalidTerms");
  await reject(s.publish.staticCall(0n,u("1"),end,false),"InvalidTerms");
  await reject(s.publish.staticCall(u("1"),u("1"),await now(),false),"InvalidTerms");
  pass("Importi non rappresentabili, quantità nulla e scadenza non futura");
  await reject(s.publish.staticCall(u("10"),u("20"),end,true),"InsufficientAllowance");
  pass("Deposito senza autorizzazione");
  // Stesso stato iniziale per i due percorsi, incluse le autorizzazioni.
  for (const escrow of [true,false]) {
    const snap=await chain.request({method:"evm_snapshot",params:[]});
    const tx=[await approveT("10"),await publish(escrow),await approveC("200"),await send(b.buy(1))];
    const gas=tx.map(x=>Number(x.gasUsed));
    console.log("Gas",escrow?"con deposito":"senza deposito","(approve TIT, publish, approve CRD, buy)",gas,"totale",gas.reduce((a,b)=>a+b));
    assert.equal(await chain.request({method:"evm_revert",params:[snap]}),true);
  }
  await approveT("10");
  await publish(true);
  assert.deepEqual(await balances(),[u("90"),0n,u("10"),0n,u("1000")]);
  pass("Custodia del lotto");
  await reject(s.buy.staticCall(1),"SelfPurchase");
  await reject(b.cancel.staticCall(1),"NotSeller");
  await reject(s.recover.staticCall(1),"NoRecoverableDeposit");
  pass("Autoacquisto, annullamento altrui e recupero anticipato rifiutati");
  await reject(b.buy.staticCall(1),"InsufficientAllowance");
  await approveC("200");
  await send(b.buy(1));
  assert.equal(await state(1),1n);
  assert.deepEqual(await balances(),[u("90"),u("10"),0n,u("200"),u("800")]);
  pass("Acquisto con deposito");
  await reject(b.buy.staticCall(1),"NotOpen");
  await reject(s.cancel.staticCall(1),"NotOpen");
  pass("Impossibile riusare il lotto venduto");
  const before=await balances();
  await publish(false);
  assert.deepEqual(await balances(),before);
  await approveC("200");
  await reject(b.buy.staticCall(2),"InsufficientAllowance");
  // Forza l'inclusione di una transazione destinata al revert, senza stima preliminare.
  await assert.rejects(send(b.buy(2,{gasLimit:500000})),e=>e.receipt?.status===0);
  assert.deepEqual(await balances(),before);
  assert.equal(await state(2),0n);
  assert.equal(await crd.allowance(B,M),u("200"));
  pass("Acquisto rifiutato senza autorizzazione TIT, saldi e stato invariati");
  await approveT("10");
  await send(b.buy(2));
  assert.equal(await state(2),1n);
  assert.deepEqual(await balances(),[u("80"),u("20"),0n,u("400"),u("600")]);
  pass("Acquisto senza deposito");
  const baseline=await balances();
  await approveT("20");
  await publish(true);
  await send(s.cancel(3));
  assert.equal(await state(3),2n);
  assert.deepEqual(await balances(),baseline);
  await reject(b.buy.staticCall(3),"NotOpen");
  pass("Annullamento con restituzione");
  await publish(true,await now()+60);
  await chain.request({method:"evm_increaseTime",params:[65]});
  await chain.request({method:"evm_mine",params:[]});
  await reject(b.buy.staticCall(4),"Expired");
  await reject(s.cancel.staticCall(4),"Expired");
  await reject(b.recover.staticCall(4),"NotSeller");
  await send(s.recover(4));
  await reject(s.recover.staticCall(4),"NotOpen");
  assert.equal(await state(4),3n);
  assert.deepEqual(await balances(),baseline);
  pass("Scadenza, recupero riservato e unico");
  await send(s.publish(u("81"),u("1"),end,false));
  await approveC("81");
  await reject(b.buy.staticCall(5),"InsufficientBalance");
  await send(s.publish(u("1.5"),u("500.5"),end,false));
  assert.equal((await market.getOffer(6)).total,u("750.75"));
  await reject(b.buy.staticCall(6),"InsufficientBalance");
  pass("Titoli e crediti insufficienti, importi frazionari");
  const [rows,total]=await market.page(1,2);
  assert.equal(total,6n);
  assert.deepEqual(Array.from(rows,r=>r.id),[5n,4n]);
  await reject(market.page(0,21),"InvalidPageSize");
  pass("Paginazione in ordine inverso e limite");
  // Le approvazioni e il primo pagamento sono validi. Solo la consegna fallisce.
  const fault=await deploy("FailingTitle");
  const other=await deploy("Marketplace",fault.target,crd.target);
  const O=other.target;
  await send(fault.transfer(S,u("10")));
  await send(fault.connect(seller).approve(O,u("10")));
  await send(other.connect(seller).publish(u("10"),u("20"),end,true));
  await send(crd.connect(buyer).approve(O,u("200")));
  await send(fault.blockDeliveryFrom(O));
  const snapshot=()=>Promise.all([crd.balanceOf(S),crd.balanceOf(B),crd.allowance(B,O),fault.balanceOf(B),fault.balanceOf(O)]);
  const saved=await snapshot();
  await assert.rejects(other.connect(buyer).buy.staticCall(1),e=>e.data===fault.interface.getError("DeliveryFailed").selector);
  await assert.rejects(send(other.connect(buyer).buy(1,{gasLimit:500000})),e=>e.receipt?.status===0);
  assert.deepEqual(await snapshot(),saved);
  assert.equal((await other.getOffer(1)).state,0n);
  pass("Errore nella consegna dopo il pagamento: ripristinati crediti, autorizzazione, titoli e stato");
  // Due operazioni firmate prima del mining sullo stesso lotto.
  for (const race of ["buy", "cancel"]) {
    await approveT("10");
    await publish(true);
    const [,id]=await market.page(0,1);
    await approveC("200");
    await send(crd.approve(M,u("200")));
    const opts={gasLimit:500000};
    await chain.request({method:"miner_stop",params:[]});
    const txs=await Promise.all([b.buy(id,opts),race==="buy"?market.buy(id,opts):s.cancel(id,opts)]);
    await chain.request({method:"evm_mine",params:[]});
    await chain.request({method:"miner_start",params:[1]});
    const receipts=await Promise.all(txs.map(tx=>rpc.getTransactionReceipt(tx.hash)));
    assert.equal(receipts[0].blockNumber,receipts[1].blockNumber);
    assert.deepEqual(receipts.map(r=>r.status).sort(),[0,1]);
    assert.equal(await state(id),race==="cancel" && receipts[1].status===1?2n:1n);
    assert.equal(await tit.balanceOf(M),0n);
    pass(race==="buy"?"Due acquisti nello stesso blocco":"Acquisto e annullamento nello stesso blocco");
  }
  await approveT("10");
  const limit=await now()+120;
  await publish(true,limit);
  const [,last]=await market.page(0,1);
  await chain.request({method:"evm_mine",params:[limit]});
  assert.equal(await now(),limit);
  await reject(b.buy.staticCall(last),"Expired");
  await s.recover.staticCall(last);
  pass("Alla scadenza esatta acquisto rifiutato e recupero consentito");
  console.log(count,"gruppi superati");
} finally {
  rpc.destroy();
  await chain.disconnect();
}

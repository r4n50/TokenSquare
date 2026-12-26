from playwright.sync_api import sync_playwright
import time,datetime
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True)
 p=b.new_page(viewport={"width":1280,"height":920})
 p.on('pageerror',lambda e: print('ERR',e))
 p.set_default_timeout(12000)
 url='http://127.0.0.1:3000'
 p.goto(url)
 p.wait_for_selector('#workspace:visible')
 print(p.inner_text('body')[:240])
 assert p.is_disabled('#prepare-publish')
 p.add_init_script('''let user=Number(sessionStorage.role||0);window.ethereum={on(){},async request({method,params=[]}){
 if(method==="eth_requestAccounts") method="eth_accounts";
 if(window.wrong && method==="eth_chainId")return "0x1";
 if(window.refuse && method==="eth_sendTransaction")throw {code:4001,message:"rejected"};
 const result=await fetch("http://127.0.0.1:8545",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:1,jsonrpc:"2.0",method,params})}).then(x=>x.json());
 if(result.error)throw result.error;
 return method==="eth_accounts"?[result.result[user]]:result.result;
 }}''')
 cfg=p.request.get(url+'/config.json').json()
 def role(n):
  p.evaluate("n=>sessionStorage.role=n",n)
  p.reload()
  p.evaluate('n=>user=n',n)
  p.wait_for_selector('#workspace:visible')
  p.wait_for_function('addr=>document.querySelector("#wallet").textContent.toLowerCase().includes(addr)',arg=cfg['participants'][n])
 def tx(selector):
  p.locator(selector).press("Enter")
  try:
   p.wait_for_selector('#review-sign:enabled')
   p.locator('#review-sign').press('Enter')
  except:
   print(p.inner_text('body')[-500:]);raise
  p.wait_for_function("()=>document.querySelector('#hash').textContent.length>0")
  time.sleep(1.25)
  p.click('#refresh')
  p.wait_for_function("()=>document.querySelector('#operation').textContent.includes('successo')")
  print(selector,p.inner_text('#operation'))
 role(0)
 p.evaluate("window.wrong=true")
 p.click('#connect')
 p.wait_for_selector('#network:visible')
 assert p.is_disabled('#prepare-publish')
 print("OK rete errata")
 role(0)
 for idx,token,qty in [(1,'titles','100'),(2,'credits','1000')]:
  p.fill('#recipient',cfg['participants'][idx]);p.select_option('#token',token);p.fill('#amount',qty);tx('#prepare-distribution')
 role(1)
 p.fill('#quantity','10');p.fill('#price','20');p.fill('#deadline',(datetime.datetime.now()+datetime.timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M'))
 p.evaluate("window.refuse=true")
 p.click('#prepare-publish');p.click('#review-sign')
 p.wait_for_function("()=>document.querySelector('#operation').textContent.includes('rifiutata')")
 print("OK rifiuto firma")
 p.evaluate("window.refuse=false")
 tx('#prepare-publish');tx('#prepare-publish')
 p.select_option('#mode','open')
 p.click('#prepare-publish');p.wait_for_selector('#review-sign:enabled')
 assert 'autorizzazione TIT' in p.inner_text('#review-details')
 p.screenshot(path='avviso.png')
 p.click('#review-cancel')
 tx('#prepare-publish')
 role(2)
 p.click('[data-action="2-buy"]')
 p.wait_for_function("()=>document.querySelector('#operation').textContent.includes('venditore')")
 print(p.inner_text('#operation'))
 tx('[data-action="1-buy"]');tx('[data-action="1-buy"]')
 role(1);tx('[data-action="2-approve"]')
 role(2);tx('[data-action="2-buy"]');tx('[data-action="2-buy"]')
 p.wait_for_function("()=>document.querySelector('#tit-balance').textContent==='20'")
 assert p.inner_text('#crd-balance')=='600'
 p.screenshot(path='mercato.png')
 p.route("http://127.0.0.1:8545/**",lambda r:r.abort())
 p.click('#refresh')
 p.wait_for_function("()=>document.querySelector('#market-status').textContent.includes('indisponibili')")
 p.unroute("http://127.0.0.1:8545/**")
 print("OK interruzione RPC")
 p.reload();p.wait_for_selector('.offer');print(p.inner_text('#offers'))
 assert p.inner_text('#offers').count('Eseguita')==2
 role(1)
 p.fill('#quantity','10');p.fill('#price','20');p.fill('#deadline',(datetime.datetime.now()+datetime.timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M'))
 tx('#prepare-publish');tx('#prepare-publish');tx('[data-action="3-cancel"]')
 tx('#prepare-publish');tx('#prepare-publish')
 for method,args in [('evm_increaseTime',[4000]),('evm_mine',[])]:
  p.request.post(cfg['rpcUrl'],data=dict(id=5,jsonrpc="2.0",method=method,params=args))
 p.click('#refresh');p.wait_for_selector('[data-action="4-recover"]')
 tx('[data-action="4-recover"]')
 p.wait_for_function("()=>document.querySelector('#tit-balance').textContent==='80'")
 print("OK ripristino, annullamento, recupero")
 b.close()

# TokenSquare

Prototipo universitario per lo scambio atomico di titoli simulati (TIT) contro crediti virtuali (CRD) su blockchain locale. Ogni lotto ha prezzo unitario fisso, quantità e scadenza. La vendita può riservare i titoli nel contratto o lasciarli nel wallet del venditore fino all'acquisto.

## Avvio

Occorrono Node.js 22 o successivo, npm e un browser con MetaMask o un wallet Ethereum compatibile con EIP-1193.

1. Aprire il terminale nella cartella che contiene `package.json`.
2. Eseguire:

   ```sh
   npm ci
   npm start
   ```

3. Attendere la riga `TokenSquare: http://127.0.0.1:3000` e aprire quell'indirizzo nel browser. Lasciare il terminale aperto.

L'avvio compila e distribuisce automaticamente i tre contratti e avvia l'interfaccia. La rete locale è in memoria. Riavviando il processo si ricreano contratti e saldi iniziali e si perdono le offerte della sessione precedente. Se una porta è occupata, si possono impostare `TS_WEB_PORT` e `TS_RPC_PORT` prima dell'avvio.

## Wallet locale

| Parametro | Valore predefinito |
| --- | --- |
| Nome rete | TokenSquare locale |
| URL RPC | http://127.0.0.1:8545 |
| Chain ID | 31337 |
| Simbolo valuta di gas | ETH |

Il terminale mostra solo gli indirizzi. Per il primo import, in privato, usare `npm start -- --show-demo-keys` al posto di `npm start` per visualizzare le chiavi **pubblicamente note, deterministiche e riservate alla rete di laboratorio**. Importarle nel wallet dedicato alla demo. L'applicazione Web riceve solo gli indirizzi e chiede al wallet di firmare le operazioni. Se il wallet chiede la configurazione della rete, usare i parametri sopra o il pulsante **Seleziona rete locale**.

## Dimostrazione

1. Collegare l'emittente e usare **Distribuisci token**. Inviare, per esempio, 100 TIT al venditore e 1000 CRD all'acquirente. Controllare le ricevute. L'emittente ha inizialmente 100.000 TIT e 1.000.000 CRD.
2. Selezionare il venditore nel wallet. Preparare un lotto da 10 TIT a 20 CRD l'uno con una scadenza futura. Scegliere **Con deposito**, rivedere la richiesta, autorizzare 10 TIT e attendere la conferma. Selezionare di nuovo **Rivedi pubblicazione** per firmare la creazione del lotto.
3. Selezionare l'acquirente. Premere **Acquista**, autorizzare 200 CRD e attendere la conferma. Premere di nuovo **Acquista** per firmare lo scambio.
4. Per la modalità **Senza deposito**, il venditore può pubblicare direttamente e poi usare **Autorizza titoli** sul lotto. L'autorizzazione è a favore del contratto, quindi più offerte possono dipendere dalla stessa disponibilità. Il mercato controlla saldo e autorizzazione al momento dell'acquisto.
5. Il proprietario di un lotto ancora aperto può annullarlo prima della scadenza. Dopo la scadenza, per un lotto con deposito non utilizzato compare **Recupera deposito**. La consultazione è disponibile anche senza collegare un wallet.

## Sviluppo e test

- `npm test` ricompila i contratti e avvia 17 gruppi di prove su una rete Ganache separata.
- `npm run benchmark` avvia una sessione dedicata con 100 offerte. Collegare un wallet di test e scegliere **Avvia RNF-06**. Lasciare la scheda visibile durante le 100 letture. Fermare prima il server normale.
- Su Windows `AVVIA.cmd` prepara le dipendenze al primo utilizzo, esegue i test e avvia il server.
- Il test browser facoltativo richiede Python, Playwright e Chromium. Eseguire `python -m pip install playwright` e `python -m playwright install chromium`. Su una rete locale appena avviata con `npm start`, eseguire in un secondo terminale `python prove/browser.py`. Usa un provider simulato, modifica i saldi di prova e avanza il tempo della rete. Riavviare il server dopo il test.

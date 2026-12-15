// Kestra Bridge, nel mondo della pagina (Meta Business Suite).
// "Aggiungi video" crea un campo file e chiama input.click() per aprire la finestra di Windows. Un tocco finto
// dell'estensione non può aprirla, e il campo spariva senza che l'estensione lo trovasse (15/12/2026).
// Solo mentre l'estensione lo chiede (data-kestra-capture="1" sulla pagina): il clic sul campo file non apre
// niente, il campo viene segnato e tenuto nella pagina, e l'estensione ci mette il video.
(() => {
  document.documentElement.dataset.kestraMain = '1';
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function (...args) {
    if (this.type === 'file' && document.documentElement.dataset.kestraCapture === '1') {
      this.setAttribute('data-kestra-file', '1');
      if (!this.isConnected) {
        this.style.display = 'none';
        (document.body || document.documentElement).appendChild(this);
      }
      return undefined;
    }
    return orig.apply(this, args);
  };
})();

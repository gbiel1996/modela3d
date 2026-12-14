// Ponto de partida: carrega o motor geométrico e monta o programa.
import { initKernel } from './kernel.js';
import { App } from './app.js';
import { UI } from './ui.js';
import { loadFont } from './shapes.js';
import { toast } from './dom.js';
import { helpDialog } from './dialogs.js';
import { prefs } from './store.js';

/** Versão do programa (aparece na tela inicial e na ajuda, para saber qual está aberta). */
export const APP_VERSION = '14/12/2026';

async function boot() {
  const vl = document.getElementById('version-line');
  if (vl) vl.textContent = `Versão de ${APP_VERSION} · furos com rosca, parafusos e comandos de CAD`;
  const loading = document.getElementById('loading');
  try {
    await initKernel();
    loadFont('montserrat').catch(() => {});
    loadFont('pacifico').catch(() => {});
    const app = new App(document.getElementById('canvas-host'));
    new UI(app);
    const restored = await app.restoreAutosave();
    app.viewport.frame();
    loading.remove();
    window.modela3d = app; // útil para depuração no console
    if (restored) toast('Seu último projeto foi recuperado automaticamente.', 'info');
    if (!prefs.get('seenHelp', false)) {
      prefs.set('seenHelp', true);
      helpDialog();
    }
  } catch (e) {
    console.error(e);
    const p = loading.querySelector('p');
    p.textContent = 'Não foi possível carregar o Modela3D. Verifique sua conexão com a internet e recarregue a página.';
    loading.classList.add('failed');
  }
}

boot();

// --- app instalável (PWA) ------------------------------------------------------
// Guarda o programa no computador (abre sem internet) e mostra o botão "Instalar app".
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Modo offline indisponível', e));
  });
}

let installPrompt = null;
const installBtn = document.getElementById('install-btn');
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (installBtn) installBtn.hidden = false;
});
installBtn?.addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  installBtn.hidden = true;
  if (outcome === 'accepted') toast('Instalando… O Modela3D vai aparecer no menu Iniciar e na área de trabalho.', 'ok', 7000);
});
window.addEventListener('appinstalled', () => {
  if (installBtn) installBtn.hidden = true;
  toast('Modela3D instalado! Abra pelo menu Iniciar ou pelo ícone na área de trabalho.', 'ok', 7000);
});

// Aberto pelo Windows com um arquivo (.modela3d, .stl, .svg) no app instalado
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    // espera o programa terminar de carregar
    for (let i = 0; i < 200 && !window.modela3d; i++) await new Promise((r) => setTimeout(r, 100));
    for (const handle of params.files) {
      try {
        await window.modela3d?.importFile(await handle.getFile());
      } catch (e) {
        console.error(e);
      }
    }
  });
}

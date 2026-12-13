// Ponto de partida: carrega o motor geométrico e monta o programa.
import { initKernel } from './kernel.js';
import { App } from './app.js';
import { UI } from './ui.js';
import { loadFont } from './shapes.js';
import { toast } from './dom.js';
import { helpDialog } from './dialogs.js';
import { prefs } from './store.js';

async function boot() {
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

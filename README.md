# Modela3D

**Modelagem 3D simples para impressoras 3D**, feita para quem produz **chaveiros e brindes de marcas**.
Inspirado em programas como AutoCAD e SolidWorks, mas sem a complicação: tudo em português, com medidas em milímetros e botões que explicam o que fazem.

Roda direto no navegador (Chrome, Edge ou Firefox), sem instalar nada: **[abrir o Modela3D](https://gbiel1996.github.io/modela3d/)**.

![Tela do Modela3D](docs/tela.jpg)

## O principal: unir peças com relevo

Selecione a base (o chaveiro) e o logo ou texto, clique em **Unir peças** e escolha como eles se juntam:

| Modo | O que acontece | Quando usar |
|---|---|---|
| **Alto relevo** | O logo/texto fica saltado, acima da superfície. Pode virar uma peça só ou ficar separado para imprimir em outra cor. | Cliente que gosta de sentir o relevo. |
| **Faceado** | O logo fica no mesmo nível da superfície, encaixado na base, como peça de outra cor. | Acabamento liso e multicor (AMS, MMU, troca de filamento). |
| **Relevo negativo** | O logo fica gravado, afundado na peça. | Visual discreto, em uma cor só. |
| **Vazado** | O desenho atravessa a peça de um lado ao outro. | Recortes e silhuetas. |
| Juntar / Furar / Só o comum | Operações básicas de modelagem (união, subtração e interseção). | Montar peças, fazer furos. |

Você escolhe a **altura ou profundidade** em milímetros (com atalhos de 2, 3 e 5 camadas de 0,2 mm), a face (**em cima** ou **embaixo**), se o logo deve ser **centralizado** e se o que passar da borda deve ser **cortado**. O resultado aparece na hora na tela, antes de aplicar, e dá para desfazer com `Ctrl+Z`.

A espessura do logo ou texto não importa: o programa ajusta sozinho para a altura escolhida.

## Desenhar sua própria peça

Clique em **Desenhar peça** (ou aperte `D`) para abrir a prancheta 2D, com grade em milímetros:

- **Ferramentas**: Linha, Curva, Retângulo (com cantos arredondados), Círculo/oval e Polígono.
- **Medidas exatas**: selecione a forma e digite centro, largura, altura, raio e rotação. Na Linha, digite o comprimento e `Enter` (`25`), com ângulo (`25<90`) ou um ponto exato (`10;5`), como no AutoCAD.
- **Furos**: ligue o botão **Furo** antes de desenhar, ou troque qualquer forma para "Furo" depois.
- **Encaixe** na grade e nos pontos (cantos, centros), `Shift` para ângulos de 15°, **cópia espelhada** para peças simétricas e **imagem de fundo** para copiar o contorno de um logo ou foto.
- **Virar peça 3D**: **Dar altura** (placas, chaveiros, suportes), com borda **reta, chanfrada ou arredondada**; ou **Girar (torno)** em volta de um eixo (copos, vasos, pinos, botões).
- A peça continua editável: dê **dois cliques** nela (ou use **Editar desenho**) para mudar o desenho depois.

## Outros recursos

- **Chaveiros prontos**: retangular, redondo e **chaveiro com nome** (o nome em letra cursiva com uma base que contorna as letras, com orelha e furo para a argola).
- **Base contornada**: cria uma placa no formato de qualquer texto ou logo, com borda, furo e orelha para argola.
- **Texto** com 10 fontes (cursivas, arredondadas, fortes), acentos (ç, ã, é…) e várias linhas. Também dá para usar a **fonte da própria marca** (.ttf ou .otf).
- **Logos em SVG**: cada cor do logo pode virar uma peça separada (multicor); o fundo branco é ignorado automaticamente.
- **Logos em imagem** (PNG/JPG): o programa transforma o contraste da imagem em relevo, com prévia e ajuste de sensibilidade.
- **Formas**: caixa (com cantos arredondados), cilindro, cone, esfera, argola, rosca, coração, estrela e polígono.
- **Importar STL** de outros programas.
- **Repetir na mesa**: faz cópias em linhas e colunas, com botão **Encher a mesa** para produzir vários chaveiros de uma vez.
- **Mover, girar e esticar** com setas na tela ou digitando as medidas; encaixe de 1 mm e 15°.
- **Mesas de impressora**: Bambu Lab A1 / A1 mini / P1 / X1, Ender 3, Prusa MK3/MK4 e outras.
- **Desfazer/refazer**, salvamento automático no navegador e arquivo de projeto (`.modela3d`).

## Exportar para imprimir

- **3MF multicor (recomendado)**: cada cor vira uma parte do mesmo objeto. No Bambu Studio, OrcaSlicer ou PrusaSlicer, é só escolher o filamento de cada parte.
- **STL — tudo junto**: um arquivo só, para imprimir em uma cor.
- **STL — um por cor (.zip)**: para fatiadores que não abrem 3MF. Abra todos os arquivos juntos e aceite carregar como um único objeto com várias partes.

Os arquivos saem sempre como sólidos fechados (sem furos na malha), prontos para o fatiador.

## Como abrir

**Online:** abra **https://gbiel1996.github.io/modela3d/** no Chrome, Edge ou Firefox.

**No seu computador (Windows):** baixe o repositório (botão verde **Code → Download ZIP**), descompacte e dê dois cliques em `Abrir-Modela3D.bat`. Ele abre o programa em `http://localhost:8080`. Feche a janela preta para parar.

> É preciso estar conectado à internet: as bibliotecas 3D e as fontes são carregadas de um CDN.

## Atalhos

| Ação | Atalho |
|---|---|
| Mover / Girar / Esticar | `M` / `G` / `E` |
| Unir peças | `U` |
| Desenhar peça | `D` |
| No desenho: Selecionar / Linha / Curva / Retângulo / Círculo / Polígono / Furo | `V` / `L` / `C` / `R` / `O` / `P` / `H` |
| Mover 1 mm (10 mm com Shift) | setas do teclado |
| Subir / descer | `PgUp` / `PgDn` |
| Desfazer / refazer | `Ctrl+Z` / `Ctrl+Y` |
| Duplicar / excluir | `Ctrl+D` / `Delete` |
| Salvar projeto | `Ctrl+S` |
| Enquadrar | `F` |
| Selecionar várias peças | `Shift` + clique |

Nos campos de medida dá para usar vírgula, contas (ex.: `30/2`) e as setas ↑ ↓.

## Como funciona por dentro

Site estático, sem etapa de compilação: HTML, CSS e JavaScript (módulos ES).

| Arquivo | Função |
|---|---|
| `js/kernel.js` | Ponte com o [Manifold](https://github.com/elalish/manifold) (operações booleanas robustas que sempre geram sólidos fechados). |
| `js/join.js` | **Unir peças**: alto relevo, faceado, relevo negativo, vazado e base contornada. |
| `js/shapes.js` | Formas paramétricas, texto e fontes ([opentype.js](https://github.com/opentypejs/opentype.js), fontes do [Fontsource](https://fontsource.org)). |
| `js/sketch.js`, `js/sketch-editor.js` | **Desenhar peça**: prancheta 2D e transformação do desenho em sólido (dar altura, bordas, girar). |
| `js/importers.js` | Importação de SVG, imagem e STL. |
| `js/exporters.js` | Exportação STL, 3MF multicor e arquivo de projeto. |
| `js/viewport.js` | Área 3D com [three.js](https://threejs.org): mesa, seleção e setas de mover/girar. |
| `js/app.js`, `js/ui.js`, `js/panels.js`, `js/join-panel.js`, `js/dialogs.js` | Interface e ações. |

Para desenvolver, rode `Abrir-Modela3D.bat` (ou qualquer servidor estático) e edite os arquivos; basta recarregar a página.

## Licença

MIT — veja [LICENSE](LICENSE). As fontes usadas são de licença aberta (SIL Open Font License), carregadas do Fontsource.

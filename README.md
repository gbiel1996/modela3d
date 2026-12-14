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

## Desenhar sua própria peça (comandos de CAD)

Clique em **Desenhar peça** (ou aperte `D`) para abrir a prancheta 2D, com grade em milímetros. Ela funciona como o AutoCAD para desenhar e como o SolidWorks para virar 3D: use os botões da esquerda ou **digite o comando e `Enter`** na linha de comando (embaixo).

| Desenhar | Atalho | | Modificar | Atalho |
|---|---|---|---|---|
| Linha | `L` | | Mover | `M` |
| Polilinha | `PL` | | Copiar | `CO` |
| Arco (3 pontos ou centro) | `A` | | Girar | `RO` |
| Círculo (raio, diâmetro, 2P, 3P) | `C` | | Espelhar | `MI` |
| Retângulo (com raio nos cantos) | `REC` | | Escala (fator ou referência) | `SC` |
| Polígono | `POL` | | Aparar | `TR` |
| Elipse | `EL` | | Estender | `EX` |
| Curva | `SPL` | | Deslocar (offset) | `O` |
| | | | Concordar (filete) | `F` |
| **Outros** | | | Chanfrar | `CHA` |
| Medir distância | `DI` | | Quebrar | `BR` |
| Extrudar (cria a peça 3D) | `EXT` | | Matriz (grade ou polar) | `AR` |
| Revolução (torno) | `REV` | | Explodir | `X` |
| Furo (liga/desliga) | `FURO` | | Apagar | `E` |

Também valem os nomes completos em português (LINHA, APARAR, DESLOCAR…) e em inglês (LINE, TRIM, OFFSET, FILLET…).

- **Pontos**: clique na tela ou digite `10;5` (absoluto), `@10;0` (a partir do último ponto), `@25<90` (distância e ângulo) ou só `25` (distância na direção do mouse).
- **Encaixe nos objetos** (`F3`): extremidade, meio, centro, quadrante e interseção, cada um com sua marca. **Orto** (`F8`) trava na horizontal/vertical; `Shift` dá ângulos de 15°.
- `Enter`, `Espaço` ou o botão direito confirmam; `Enter` vazio repete o último comando; `Esc` cancela. Selecione os objetos antes ou depois do comando; arrastando da esquerda para a direita pega o que está inteiro dentro, da direita para a esquerda pega o que encosta.
- **Contornos como no SolidWorks**: o que fecha um contorno vira peça; um contorno dentro de outro vira furo (e um dentro do furo vira ilha). Pontas soltas aparecem em vermelho. O botão **Furo** continua valendo para marcar furos.
- **Medidas exatas** também no painel da direita: comprimento e ângulo da linha, raio do arco, centro e tamanho das formas.
- **Imagem de fundo** para copiar o contorno de um logo ou foto, e **cópia espelhada** para peças simétricas.
- **Virar peça 3D**: `EXT` (ou **Dar altura**) para placas, chaveiros e suportes, com borda **reta, chanfrada ou arredondada**; ou `REV` (**Girar**) em volta do eixo, para copos, vasos, pinos e botões.
- A peça continua editável: dê **dois cliques** nela (ou use **Editar desenho**) para mudar o desenho depois.

## Furos, roscas, parafusos e porcas

### Assistente de furo

Selecione a peça e clique em **Furo** (ou aperte `H`). Escolha o tipo, o parafuso (**tipo de rosca** e **medida**) e **clique na peça** onde vai cada furo, em qualquer face: o furo entra reto na face clicada. Também há atalhos para **centro**, **4 cantos** e **furos em círculo**. O resultado aparece na hora e dá para desfazer com `Ctrl+Z`.

| Tipo | Para que serve |
|---|---|
| **Simples** | Passar parafuso, pino ou eixo — **com ou sem rosca**. Sem rosca: folga justa, normal ou folgada (ISO 273) ou diâmetro livre. |
| **Escareado** | Cabeça chata rente à superfície, com ou sem rosca. Escolha o tipo de parafuso: Allen (ISO 10642), Phillips/fenda (ISO 7046), oval (ISO 7047), madeira ou polegada 82°. |
| **Rebaixado** | A cabeça entra num degrau, com ou sem rosca. Tipo de parafuso: Allen (ISO 4762), Allen baixo (DIN 7984), abaulado (ISO 7380), sextavado com espaço para a chave (ISO 4017), panela (ISO 7045) ou cilíndrico com fenda (ISO 1207). |
| **Inserto** | Inserto metálico colocado a quente (medidas de insertos comuns, editáveis). |
| **Porca embutida** | Encaixe sextavado por cima ou rasgo para a porca entrar pelo lado. |
| **Autoatarraxante** | Furo-guia para o parafuso abrir a rosca no plástico. |
| **Ímã** | Encaixe para ímã de neodímio (3×2 a 20×3 mm), aberto ou escondido dentro da peça (com a altura para pausar a impressão). |
| **Rasgo** | Furo alongado para ajustar a posição, com comprimento e ângulo. |
| **Rolamento** | Encaixe para rolamento (608, 625, 6001, MR…), apertado, normal ou folgado, com furo para o eixo. |

**Tipos de rosca**: métrica grossa e fina, polegada (UNC/UNF), gás (BSP), trapezoidal ou **personalizada** (diâmetro, passo, perfil e entradas). Com rosca, escolha a folga para impressão e o sentido (direita/esquerda).

Opções: **passante** ou **cego** (com fundo), **chanfro na entrada** e **formato gota** (furo deitado que imprime sem suporte).

### Furar com um parafuso (Unir peças)

Posicione um parafuso (ou porca, arruela, barra roscada) atravessando a peça, selecione os dois e use **Unir peças → Furar**. Escolha se o furo **leva rosca** ou é **de passagem**: o programa faz o furo certo para aquele parafuso, com folga, rebaixo ou escareado para a cabeça (e encaixe quadrado no parafuso francês). Porcas e arruelas viram encaixe. Os parafusos continuam no projeto. **Formato exato** tira o volume como ele é, sem folga.

### Fixadores e roscas prontos

- **Parafuso**: 18 tipos — sextavado, sextavado flangeado, Allen cilíndrico, Allen baixo, abaulado, escareado Allen, de ombro, sem cabeça (grampo), panela Phillips, cilíndrico com fenda, chato Phillips, oval, para madeira/plástico (com ponta), recartilhado, borboleta, olhal, francês e prisioneiro. Com **qualquer tipo de rosca** (métrica, polegada, gás, trapezoidal ou personalizada), comprimento e parte roscada à escolha.
- **Porca**: sextavada, fina (contraporca), quadrada, flangeada, cega (calota), borboleta, recartilhada e castelo, com qualquer tipo de rosca. Com rosca modelada ou furo liso.
- **Arruela**: lisa, larga e espaçador.
- **Barra roscada** e **luva roscada** (rosca por dentro): todas as roscas do catálogo ou uma **personalizada** (diâmetro, passo, perfil métrico, Whitworth, trapezoidal, quadrado, redondo ou dente de serra, várias entradas, rosca esquerda).
- **Pote com tampa**: pote e tampa rosqueáveis. Diâmetro, parede, passo e folga mudam juntos nas duas peças.

A **folga para impressão** (justa, normal ou folgada) deixa a rosca encaixar depois de impressa. Para ver furos e roscas por dentro, use a **vista em corte**.

## Ferramentas de CAD

Ferramentas inspiradas no SolidWorks:

- **Cortar com plano**: divide a peça em duas (com opção de virar a parte de cima para imprimir sem suporte) ou tira um pedaço.
- **Repetir em círculo** (padrão circular), além de repetir em linhas e colunas.
- **Oco (casca)**: caixa, cilindro e desenho viram potes e caixas, com a parede escolhida, abertos em cima ou fechados.
- **Torcer e afunilar** a extrusão do desenho (vasos e peças decorativas).
- **Vista em corte**: mostra o interior das peças, com o corte em laranja.
- **Volume e peso**: volume e peso maciço em PLA, PETG ou ABS.

## Outros recursos

- **Chaveiros prontos**: retangular, redondo e **chaveiro com nome** (o nome em letra cursiva com uma base que contorna as letras, com orelha e furo para a argola).
- **Base contornada**: cria uma placa no formato de qualquer texto ou logo, com borda, furo e orelha para argola.
- **Texto** com 10 fontes (cursivas, arredondadas, fortes), acentos (ç, ã, é…) e várias linhas. Também dá para usar a **fonte da própria marca** (.ttf ou .otf).
- **Logos em SVG**: cada cor do logo pode virar uma peça separada (multicor); o fundo branco é ignorado automaticamente.
- **Logos em imagem** (PNG/JPG): o programa transforma o contraste da imagem em relevo, com prévia e ajuste de sensibilidade.
- **Formas**: caixa (com cantos arredondados), cilindro, cone, esfera, argola, rosquinha, coração, estrela e polígono.
- **Importar STL** de outros programas.
- **Repetir na mesa**: faz cópias em linhas e colunas, com botão **Encher a mesa** para produzir vários chaveiros de uma vez, ou em círculo.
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

**Como app no PC (recomendado no Windows):** abra o link acima no **Edge** ou no **Chrome** e clique em **Instalar app** (na barra de cima do Modela3D, ou no ícone de instalar da barra de endereço). O Modela3D ganha janela própria, ícone no menu Iniciar e na área de trabalho, **funciona sem internet** depois da primeira vez e se atualiza sozinho. Arquivos `.modela3d`, `.stl` e `.svg` podem ser abertos com ele pelo Windows. Não é um `.exe`, então o Controle de Aplicativo Inteligente do Windows não bloqueia.

**Pelo ZIP (sem instalar):** baixe o repositório (botão verde **Code → Download ZIP**), clique com o botão direito no ZIP → **Propriedades** → marque **Desbloquear** → OK, descompacte e dê dois cliques em `Abrir-Modela3D.bat`. Ele abre o programa em `http://localhost:8080`. Feche a janela preta para parar. (Sem o "Desbloquear", o Controle de Aplicativo Inteligente do Windows pode bloquear o `.bat`.)

Para saber qual versão está aberta, veja a data na tela inicial ou no fim da ajuda (`?`).

> Na primeira vez é preciso estar conectado à internet: as bibliotecas 3D e as fontes vêm de um CDN. No app instalado, elas ficam guardadas para usar sem internet.

## Atalhos

| Ação | Atalho |
|---|---|
| Mover / Girar / Esticar | `M` / `G` / `E` |
| Unir peças | `U` |
| Assistente de furo | `H` |
| Desenhar peça | `D` |
| No desenho: comandos de CAD | digite o atalho e `Enter` (veja a tabela acima) |
| No desenho: orto / encaixe nos objetos | `F8` / `F3` |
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
| `js/threads.js` | Roscas (hélice varrida + núcleo) e fixadores: parafusos, porcas, arruelas, barra/luva roscada e pote com tampa, com tabelas ISO/DIN. |
| `js/holes.js`, `js/hole-panel.js` | **Assistente de furo**: geometria de cada tipo de furo e o painel. |
| `js/shapes.js` | Formas paramétricas, texto e fontes ([opentype.js](https://github.com/opentypejs/opentype.js), fontes do [Fontsource](https://fontsource.org)). |
| `js/sketch.js`, `js/sketch-editor.js` | **Desenhar peça**: prancheta 2D e transformação do desenho em sólido (dar altura, bordas, girar). |
| `js/cad.js`, `js/sketch-commands.js` | Geometria de CAD (interseções, aparar, estender, deslocar, concordar, contornos fechados) e a linha de comando com os comandos. |
| `js/importers.js` | Importação de SVG, imagem e STL. |
| `js/exporters.js` | Exportação STL, 3MF multicor e arquivo de projeto. |
| `js/viewport.js` | Área 3D com [three.js](https://threejs.org): mesa, seleção e setas de mover/girar. |
| `js/app.js`, `js/ui.js`, `js/panels.js`, `js/join-panel.js`, `js/dialogs.js` | Interface e ações (inclui cortar com plano e repetir em círculo). |

Para desenvolver, rode `Abrir-Modela3D.bat` (ou qualquer servidor estático) e edite os arquivos; basta recarregar a página.

## Licença

MIT — veja [LICENSE](LICENSE). As fontes usadas são de licença aberta (SIL Open Font License), carregadas do Fontsource.

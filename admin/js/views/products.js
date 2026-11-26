// Gerenciamento de produtos: listagem, busca, filtros, edição rápida de preço,
// editor completo (com imagem) e exclusão com confirmação.
import { Api } from '../api.js';
import {
  h, icon, toast, confirmar, setLoading, formatBRL, centsToInput, parsePriceInput, formatBytes, preencher,
} from '../ui.js';
import { processImage, ACCEPTED_TYPES } from '../image.js';
import { definirGuardaSaida } from '../main.js';

const NAME_MAX = 80;
const DESCRIPTION_MAX = 600;

const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function renderProducts(root) {
  let produtos = [];
  let busca = '';
  let filtro = 'todos';

  const botaoNovo = h('button', { type: 'button', class: 'botao botao-primario', onclick: () => abrirEditor(null) },
    icon('fa-solid fa-plus'), 'Novo produto');

  root.append(h('div', { class: 'pagina-cabecalho' },
    h('div', {},
      h('h1', { class: 'pagina-titulo' }, 'Produtos'),
      h('p', { class: 'pagina-sub' }, 'As alterações aparecem no site imediatamente, sem novo deploy.')),
    h('div', { class: 'pagina-acoes' }, botaoNovo)));

  const campoBusca = h('input', {
    type: 'search', placeholder: 'Buscar por nome ou descrição', 'aria-label': 'Buscar produtos',
    oninput: (e) => { busca = e.target.value; desenhar(); },
  });
  const botoesFiltro = ['todos', 'publicados', 'ocultos', 'sem-imagem'].map((valor) => h('button', {
    type: 'button', 'aria-pressed': String(valor === filtro),
    onclick: () => {
      filtro = valor;
      botoesFiltro.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.valor === valor)));
      desenhar();
    },
    dataset: { valor },
  }, { todos: 'Todos', publicados: 'Publicados', ocultos: 'Ocultos', 'sem-imagem': 'Sem imagem' }[valor]));
  const contagem = h('span', { class: 'contagem', 'aria-live': 'polite' });
  const corpo = h('div', { 'aria-busy': 'true' },
    h('ul', { class: 'lista-simples' }, [0, 1, 2, 3].map(() => h('li', {},
      h('span', { class: 'miniatura esqueleto' }),
      h('div', { class: 'lista-simples-info' }, h('strong', { class: 'esqueleto' }, ' '))))));

  root.append(h('div', { class: 'cartao' },
    h('div', { class: 'barra-ferramentas' },
      h('label', { class: 'busca' }, icon('fa-solid fa-magnifying-glass'), campoBusca),
      h('div', { class: 'filtros', role: 'group', 'aria-label': 'Filtrar produtos' }, botoesFiltro),
      contagem),
    corpo));

  async function carregar() {
    const dados = await Api.listProducts();
    produtos = dados.products;
    corpo.removeAttribute('aria-busy');
    desenhar();
  }

  function filtrados() {
    const termo = normalizar(busca.trim());
    return produtos.filter((p) => {
      if (filtro === 'publicados' && !p.published) return false;
      if (filtro === 'ocultos' && p.published) return false;
      if (filtro === 'sem-imagem' && p.image) return false;
      return !termo || normalizar(`${p.name} ${p.description}`).includes(termo);
    });
  }

  function desenhar() {
    const lista = filtrados();
    contagem.textContent = lista.length === produtos.length
      ? `${produtos.length} produto${produtos.length === 1 ? '' : 's'}`
      : `${lista.length} de ${produtos.length}`;

    if (!produtos.length) {
      corpo.replaceChildren(h('div', { class: 'estado-vazio' },
        icon('fa-solid fa-shirt'),
        h('strong', {}, 'Nenhum produto cadastrado'),
        h('p', {}, 'Cadastre a primeira peça para ela aparecer na coleção do site.'),
        h('button', { type: 'button', class: 'botao botao-primario', onclick: () => abrirEditor(null) }, icon('fa-solid fa-plus'), 'Novo produto')));
      return;
    }
    if (!lista.length) {
      corpo.replaceChildren(h('div', { class: 'estado-vazio' },
        icon('fa-solid fa-magnifying-glass'),
        h('strong', {}, 'Nenhum produto encontrado'),
        h('p', {}, 'Tente outro termo de busca ou filtro.')));
      return;
    }

    corpo.replaceChildren(h('table', { class: 'tabela-produtos' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Produto'), h('th', { scope: 'col' }, 'Preço'), h('th', { scope: 'col' }, 'Status'),
        h('th', { scope: 'col' }, 'Ordem'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Ações')))),
      h('tbody', {}, lista.map(linha))));
  }

  function linha(p) {
    const celulaPreco = h('td', {});
    const desenharPreco = () => celulaPreco.replaceChildren(h('button', {
      type: 'button', class: 'preco-editavel', title: 'Editar preço', 'aria-label': `Editar preço de ${p.name}: ${formatBRL(p.price)}`,
      onclick: () => editarPreco(p, celulaPreco, desenharPreco),
    }, formatBRL(p.price), icon('fa-solid fa-pen')));
    desenharPreco();

    return h('tr', {},
      h('td', {}, h('div', { class: 'col-produto' },
        h('span', { class: 'miniatura' }, p.image ? h('img', { src: p.image, alt: '', loading: 'lazy' }) : icon('fa-regular fa-image')),
        h('div', { class: 'col-produto-texto' }, h('strong', {}, p.name), p.description && h('span', {}, p.description)))),
      celulaPreco,
      h('td', {}, h('span', { class: `selo ${p.published ? 'selo-publicado' : 'selo-oculto'}` }, p.published ? 'Publicado' : 'Oculto'),
        !p.image ? h('span', { class: 'selo selo-alerta', title: 'Sem imagem' }, icon('fa-regular fa-image')) : null),
      h('td', { class: 'col-ordem' }, String(p.order)),
      h('td', { class: 'col-acoes' },
        h('button', { type: 'button', class: 'botao-icone', title: 'Editar', 'aria-label': `Editar ${p.name}`, onclick: () => abrirEditor(p) }, icon('fa-solid fa-pen-to-square')),
        h('button', { type: 'button', class: 'botao-icone perigo', title: 'Excluir', 'aria-label': `Excluir ${p.name}`, onclick: () => excluir(p) }, icon('fa-regular fa-trash-can'))));
  }

  /* ---------- Edição rápida de preço ---------- */
  function editarPreco(p, celula, restaurar) {
    const input = h('input', {
      type: 'text', inputmode: 'decimal', value: centsToInput(p.price), 'aria-label': `Novo preço de ${p.name}`, autocomplete: 'off',
    });
    const salvar = h('button', { type: 'submit', class: 'botao-icone', 'aria-label': 'Salvar preço', title: 'Salvar' }, icon('fa-solid fa-check'));
    const cancelar = h('button', { type: 'button', class: 'botao-icone', 'aria-label': 'Cancelar', title: 'Cancelar', onclick: restaurar }, icon('fa-solid fa-xmark'));
    const form = h('form', { class: 'preco-form', novalidate: true }, input, salvar, cancelar);
    let enviando = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (enviando) return;
      const cents = parsePriceInput(input.value);
      if (!cents) {
        toast('Preço inválido. Use o formato 89,90.', 'erro');
        input.focus();
        return;
      }
      if (cents === p.price) return restaurar();
      enviando = true;
      setLoading(salvar, true);
      try {
        const { product } = await Api.updateProduct(p.id, { price: centsToInput(cents) });
        Object.assign(p, product);
        toast(`Preço de “${p.name}” atualizado para ${formatBRL(p.price)}.`);
        desenhar();
      } catch (err) {
        if (err.status !== 401) toast(err.message, 'erro');
        enviando = false;
        setLoading(salvar, false);
        input.focus();
      }
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); restaurar(); } });
    celula.replaceChildren(form);
    input.focus();
    input.select();
  }

  /* ---------- Exclusão ---------- */
  async function excluir(p) {
    const ok = await confirmar({
      titulo: `Excluir “${p.name}”?`,
      texto: 'O produto e a imagem dele serão removidos do banco e deixarão de aparecer no site. Esta ação não pode ser desfeita.',
      botao: 'Excluir produto',
    });
    if (!ok) return;
    try {
      await Api.deleteProduct(p.id);
      produtos = produtos.filter((x) => x.id !== p.id);
      desenhar();
      toast(`“${p.name}” foi excluído.`);
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'erro');
    }
  }

  /* ---------- Editor ---------- */
  async function abrirEditor(produto) {
    const resultado = await editorProduto(produto, produtos);
    if (!resultado) return;
    const idx = produtos.findIndex((x) => x.id === resultado.id);
    if (idx >= 0) produtos[idx] = resultado; else produtos.push(resultado);
    produtos.sort((a, b) => a.order - b.order || new Date(a.createdAt) - new Date(b.createdAt));
    desenhar();
  }

  await carregar();

  // Link direto vindo da visão geral: #/produtos/<id>
  const idDireto = location.hash.split('/')[2];
  if (idDireto) {
    history.replaceState(null, '', '#/produtos');
    const alvo = produtos.find((p) => p.id === idDireto);
    if (alvo) abrirEditor(alvo);
  }
}

/** Abre o editor e resolve com o produto salvo (ou null se cancelado). */
function editorProduto(produto, todos) {
  const editando = Boolean(produto);
  const proximaOrdem = todos.reduce((m, p) => Math.max(m, p.order + 1), 0);

  return new Promise((resolve) => {
    let imagem = { modo: 'manter', processada: null }; // manter | nova | remover
    let salvo = null;
    let processando = false;

    const nome = h('input', { type: 'text', name: 'name', maxlength: String(NAME_MAX), required: true, value: produto?.name || '', autocomplete: 'off' });
    const descricao = h('textarea', { name: 'description', maxlength: String(DESCRIPTION_MAX), rows: 5 }, produto?.description || '');
    const preco = h('input', { type: 'text', name: 'price', inputmode: 'decimal', placeholder: '0,00', value: produto ? centsToInput(produto.price) : '', autocomplete: 'off' });
    const ordem = h('input', { type: 'number', name: 'order', min: '0', max: '100000', step: '1', value: String(produto?.order ?? proximaOrdem) });
    const publicado = h('input', { type: 'checkbox', name: 'published', checked: produto ? produto.published : true });
    const contadorNome = h('span', { class: 'campo-ajuda' });
    const contadorDescricao = h('span', { class: 'campo-ajuda' });
    const erroNome = h('span', { class: 'campo-erro', hidden: true });
    const erroPreco = h('span', { class: 'campo-erro', hidden: true });
    const avisoRodape = h('div', { class: 'aviso aviso-erro', role: 'alert', hidden: true });

    const atualizarContadores = () => {
      contadorNome.textContent = `${nome.value.length}/${NAME_MAX}`;
      contadorDescricao.textContent = `${descricao.value.length}/${DESCRIPTION_MAX}`;
    };
    atualizarContadores();

    /* Imagem */
    const arquivo = h('input', { type: 'file', accept: ACCEPTED_TYPES.join(','), hidden: true });
    const areaImagem = h('div', { class: 'imagem-area' });
    const infoImagem = h('p', { class: 'imagem-info', 'aria-live': 'polite' });
    const erroImagem = h('div', { class: 'aviso aviso-erro imagem-erro', role: 'alert', hidden: true });
    const acoesImagem = h('div', { class: 'imagem-acoes' });

    function desenharImagem() {
      const url = imagem.modo === 'nova' ? imagem.processada.previewUrl
        : imagem.modo === 'manter' ? produto?.image : null;
      preencher(areaImagem,
        url
          ? h('img', { src: url, alt: 'Pré-visualização da imagem do produto' })
          : h('button', { type: 'button', class: 'imagem-vazia', onclick: () => arquivo.click() },
            icon('fa-regular fa-image'), h('strong', {}, 'Adicionar imagem'), 'Clique ou arraste uma foto (JPG, PNG ou WebP)'),
        imagem.modo === 'nova' ? h('span', { class: 'selo selo-publicado imagem-selo' }, 'Nova') : null,
        processando ? h('div', { class: 'imagem-processando' }, h('span', { class: 'spinner' })) : null,
      );

      if (imagem.modo === 'nova') {
        const p = imagem.processada;
        infoImagem.textContent = `Otimizada: ${p.width}×${p.height} px · ${p.type.replace('image/', '').toUpperCase()} · ${formatBytes(p.size)} (original ${formatBytes(p.originalSize)})`;
      } else if (imagem.modo === 'remover') {
        infoImagem.textContent = 'A imagem será removida ao salvar.';
      } else if (produto?.image) {
        infoImagem.textContent = `Imagem atual · ${(produto.imageMime || '').replace('image/', '').toUpperCase()} · ${formatBytes(produto.imageSize)}`;
      } else {
        infoImagem.textContent = 'Sem imagem. A foto é redimensionada e comprimida antes do envio.';
      }

      const temImagem = Boolean(url);
      preencher(acoesImagem,
        h('button', { type: 'button', class: 'botao botao-secundario botao-pequeno', disabled: processando, onclick: () => arquivo.click() },
          icon('fa-solid fa-upload'), temImagem ? 'Trocar imagem' : 'Escolher imagem'),
        temImagem && h('button', {
          type: 'button', class: 'botao botao-fantasma botao-pequeno botao-perigo-texto', disabled: processando,
          onclick: () => { imagem = { modo: produto?.image ? 'remover' : 'manter', processada: null }; desenharImagem(); },
        }, icon('fa-regular fa-trash-can'), 'Remover'),
        imagem.modo !== 'manter' && produto?.image && h('button', {
          type: 'button', class: 'botao botao-fantasma botao-pequeno', disabled: processando,
          onclick: () => { imagem = { modo: 'manter', processada: null }; desenharImagem(); },
        }, icon('fa-solid fa-rotate-left'), 'Desfazer'),
      );
    }

    async function receberArquivo(file) {
      if (!file) return;
      erroImagem.hidden = true;
      processando = true;
      desenharImagem();
      try {
        const processada = await processImage(file);
        if (imagem.processada) URL.revokeObjectURL(imagem.processada.previewUrl);
        imagem = { modo: 'nova', processada };
      } catch (err) {
        erroImagem.textContent = err.message || 'Imagem inválida.';
        erroImagem.hidden = false;
      } finally {
        processando = false;
        arquivo.value = '';
        desenharImagem();
      }
    }
    arquivo.addEventListener('change', () => receberArquivo(arquivo.files[0]));
    areaImagem.addEventListener('dragover', (e) => { e.preventDefault(); areaImagem.classList.add('arrastando'); });
    areaImagem.addEventListener('dragleave', () => areaImagem.classList.remove('arrastando'));
    areaImagem.addEventListener('drop', (e) => {
      e.preventDefault();
      areaImagem.classList.remove('arrastando');
      receberArquivo(e.dataTransfer.files[0]);
    });
    desenharImagem();

    /* Estrutura */
    const botaoSalvar = h('button', { type: 'submit', class: 'botao botao-primario' }, editando ? 'Salvar alterações' : 'Cadastrar produto');
    const form = h('form', { novalidate: true },
      h('div', { class: 'editor-cabecalho' },
        h('h2', { id: 'editorTitulo' }, editando ? 'Editar produto' : 'Novo produto'),
        h('button', { type: 'button', class: 'botao-icone', 'aria-label': 'Fechar', onclick: () => tentarFechar() }, icon('fa-solid fa-xmark'))),
      h('div', { class: 'editor-corpo' },
        h('div', { class: 'imagem-coluna' }, areaImagem, infoImagem, acoesImagem, erroImagem, arquivo),
        h('div', {},
          h('label', { class: 'campo' },
            h('span', { class: 'campo-linha' }, h('span', { class: 'campo-rotulo' }, 'Nome'), contadorNome),
            nome, erroNome),
          h('label', { class: 'campo' },
            h('span', { class: 'campo-linha' }, h('span', { class: 'campo-rotulo' }, 'Descrição'), contadorDescricao),
            descricao),
          h('div', { class: 'linha-dupla' },
            h('label', { class: 'campo' },
              h('span', { class: 'campo-rotulo' }, 'Preço'),
              h('span', { class: 'campo-prefixo' }, h('span', {}, 'R$'), preco),
              erroPreco),
            h('label', { class: 'campo' },
              h('span', { class: 'campo-rotulo' }, 'Ordem'),
              ordem)),
          h('p', { class: 'campo-ajuda' }, 'A ordem define a posição na coleção (menor aparece primeiro).'),
          h('div', { class: 'publicar-linha' },
            h('div', {}, h('strong', {}, 'Publicado no site'), h('span', {}, 'Produtos ocultos ficam salvos, mas não aparecem para os visitantes.')),
            h('label', { class: 'interruptor' }, publicado, h('span', { class: 'interruptor-trilho' }), h('span', { class: 'sr-only' }, 'Publicado'))))),
      h('div', { class: 'editor-rodape' },
        avisoRodape,
        h('button', { type: 'button', class: 'botao botao-secundario', onclick: () => tentarFechar() }, 'Cancelar'),
        botaoSalvar));

    const dialog = h('dialog', { class: 'modal modal-editor', 'aria-labelledby': 'editorTitulo' }, form);
    document.body.append(dialog);

    const estadoInicial = () => JSON.stringify([nome.value, descricao.value, preco.value, ordem.value, publicado.checked]);
    const inicial = estadoInicial();
    const alterado = () => estadoInicial() !== inicial || imagem.modo !== 'manter';

    form.addEventListener('input', () => {
      atualizarContadores();
      document.body.dataset.alteracoesPendentes = alterado() ? '1' : '';
    });

    async function tentarFechar() {
      if (processando) return;
      if (alterado() && !(await confirmar({
        titulo: 'Descartar alterações?', texto: 'As alterações feitas neste produto ainda não foram salvas.', botao: 'Descartar',
      }))) return;
      dialog.close();
    }
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); tentarFechar(); });
    dialog.addEventListener('close', () => {
      if (imagem.processada) URL.revokeObjectURL(imagem.processada.previewUrl);
      document.body.dataset.alteracoesPendentes = '';
      definirGuardaSaida(null);
      dialog.remove();
      resolve(salvo);
    });
    definirGuardaSaida(async () => {
      if (!alterado()) return true;
      const ok = await confirmar({ titulo: 'Descartar alterações?', texto: 'As alterações feitas neste produto ainda não foram salvas.', botao: 'Descartar' });
      if (ok) dialog.close();
      return ok;
    });

    function validar() {
      let ok = true;
      const marcar = (input, erroEl, msg) => {
        input.closest('.campo').classList.toggle('invalido', Boolean(msg));
        erroEl.textContent = msg || '';
        erroEl.hidden = !msg;
        if (msg) ok = false;
      };
      marcar(nome, erroNome, nome.value.trim() ? '' : 'Informe o nome do produto.');
      marcar(preco, erroPreco, parsePriceInput(preco.value) ? '' : 'Informe um preço válido, como 89,90.');
      return ok;
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (processando) return;
      avisoRodape.hidden = true;
      if (!validar()) {
        form.querySelector('.invalido input')?.focus();
        return;
      }
      const ordemValor = Number.parseInt(ordem.value, 10);
      const dados = {
        name: nome.value,
        description: descricao.value,
        price: preco.value,
        published: publicado.checked,
        order: Number.isFinite(ordemValor) && ordemValor >= 0 ? Math.min(ordemValor, 100000) : 0,
      };
      if (imagem.modo === 'nova') dados.image = imagem.processada.dataUrl;
      if (imagem.modo === 'remover') dados.removeImage = true;

      setLoading(botaoSalvar, true);
      try {
        const { product } = editando ? await Api.updateProduct(produto.id, dados) : await Api.createProduct(dados);
        salvo = product;
        toast(editando ? `“${product.name}” foi atualizado.` : `“${product.name}” foi cadastrado.`);
        dialog.close();
      } catch (err) {
        if (err.status === 401) return;
        avisoRodape.textContent = err.message;
        avisoRodape.hidden = false;
      } finally {
        setLoading(botaoSalvar, false);
      }
    });

    dialog.showModal();
    nome.focus();
  });
}

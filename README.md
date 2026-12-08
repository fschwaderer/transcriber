# Transcritor de áudios do WhatsApp

Transforma mensagens de voz do **WhatsApp Web** em texto no seu próprio computador. Não exige chave de API nem assinatura de um serviço de transcrição.

Este guia foi escrito para quem nunca programou. Você não precisa abrir um terminal, instalar Git ou digitar comandos para a instalação recomendada.

**Versão atual:** painel **0.9.1**, ponte **0.5.1** e servidor **0.2.0**. Veja o [changelog resumido de correções, melhorias e novos recursos](CHANGELOG.md). Para atualizar o navegador, substitua os **dois scripts** no Tampermonkey e recarregue o WhatsApp Web; as cópias `.user.txt` para compartilhar estão na pasta `browser`.

## O que você precisa

- Um computador **Intel ou AMD com Windows 10 ou 11 de 64 bits (x64)**. Esta instalação não atende Windows de 32 bits nem Windows ARM.
- Google Chrome ou Microsoft Edge e uma conta do WhatsApp. O Edge já vem no Windows; se preferir, [baixe o Chrome pelo site oficial](https://www.google.com/chrome/), abra o arquivo baixado e siga a instalação.
- Internet para instalar e baixar o modelo de transcrição na primeira utilização.
- Espaço livre para o programa, suas dependências e o modelo; reserve alguns GB. O desempenho depende do computador.

O instalador baixa **Node.js 22** e, se não encontrar um Python 3.13 x64 instalado, **Python 3.13.17 de 64 bits**, sem exigir que você escolha as versões. O Python novo fica numa pasta própria do usuário e o Node fica dentro do projeto. Uma instalação existente de Python 3.13 x64 pode ser reutilizada; não é preciso desinstalar outras versões.

Para conferir seu computador, clique com o botão direito no **Iniciar** (símbolo do Windows na barra inferior), abra **Sistema** e procure **Tipo de sistema**. Deve informar sistema operacional de 64 bits e processador baseado em x64. Este passo a passo é para Windows; os arquivos `.bat` não instalam o programa em macOS ou Linux.

Você instalará duas partes: o programa que transcreve no computador (etapas 1 e 2) e os botões que aparecem no WhatsApp Web (etapa 3). Faça as etapas na ordem e use sempre o mesmo navegador.

## 1. Baixar e guardar o programa

1. Abra [a página do projeto no GitHub](https://github.com/fschwaderer/transcriber).
2. Clique no botão verde **Code** e depois em **Download ZIP**. Também pode [baixar o ZIP diretamente](https://github.com/fschwaderer/transcriber/archive/refs/heads/main.zip).
3. Pressione **Windows+E** para abrir o Explorador de Arquivos e clique em **Downloads**, à esquerda. Procure `transcriber-main.zip` (pode aparecer como `transcriber-main`). Clique com o botão direito nele, escolha **Extrair tudo** e depois **Extrair**.
4. Abra a pasta extraída. Se houver outra pasta `transcriber-main` dentro dela, abra-a também. A pasta correta contém `instalar.bat`, `README.md` e as pastas `browser`, `scripts` e `server`.
5. Guarde essa pasta em um lugar fixo: selecione-a, pressione **Ctrl+X**, abra a pasta de destino no Explorador e pressione **Ctrl+V**. Você pode renomeá-la para `Transcriber` com **F2**. Anote onde ficou, pois precisará voltar a ela.

Para ver os nomes completos: no Windows 11, abra **Exibir → Mostrar → Extensões de nomes de arquivos**; no Windows 10, abra a aba **Exibir** e marque **Extensões de nomes de arquivos**. Para ler este guia fora do GitHub, clique com o botão direito em `README.md` e escolha **Abrir com → Bloco de Notas**.

**Não execute de dentro do ZIP.** Não apague nem mova essa pasta depois de instalar: o início automático depende dela. Evite pastas sincronizadas com OneDrive para não sincronizar modelos e dependências grandes.

## 2. Instalar com dois cliques

1. Dê dois cliques em **instalar.bat**. Se o Explorador esconder as extensões, ele pode aparecer apenas como **instalar**, com tipo “Arquivo em Lotes do Windows”.
2. Uma janela vai mostrar o andamento. Aguarde até aparecer **Instalacao concluida!**. Os downloads podem levar vários minutos. Não feche a janela durante a instalação.
3. Pressione uma tecla quando for solicitado para fechar a janela.
4. Abra [a verificação do programa](http://127.0.0.1:3210/health). Se aparecer um texto contendo `"status":"ok"`, o servidor local está funcionando.

O instalador baixa as ferramentas de sites oficiais, verifica o download do Node e a assinatura do instalador do Python, instala as bibliotecas de áudio, cria `server/.env` a partir do exemplo quando necessário e configura o início automático **quando o usuário atual entrar no Windows**. Ele inicia o servidor imediatamente, em segundo plano. Não é necessário deixar essa janela aberta.

É normal aparecer `"worker":{"status":"stopped"...}` na verificação antes do primeiro áudio: o motor só carrega quando precisa transcrever. O servidor funcionar ainda não significa que a extensão do navegador esteja instalada; faça a próxima etapa.

Se a instalação falhar, leia a última mensagem de erro. Confira a internet e execute **instalar.bat** novamente. Suas configurações existentes são preservadas. Consulte também a seção de problemas abaixo.

## 3. Preparar o navegador (uma vez)

Esta parte precisa ser feita por você: o programa não instala extensões nem concede permissões no navegador automaticamente.

1. No navegador que usará para o WhatsApp, abra a loja correspondente: [Tampermonkey para Chrome](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) ou [Tampermonkey para Edge](https://microsoftedge.microsoft.com/addons/detail/iikmkjmpaadaobahmlepeloendndfphd). Clique em **Usar no Chrome** ou **Obter** e confirme **Adicionar extensão**. Não precisa instalar nos dois navegadores. O Tampermonkey permite executar os dois scripts que adicionam o transcritor ao WhatsApp.
2. Clique na barra de endereços, digite `chrome://extensions` (Chrome) ou `edge://extensions` (Edge) e pressione **Enter**. Encontre **Tampermonkey**, clique em **Detalhes** e ative **Permitir scripts de usuário**, se essa opção aparecer. Se ela não aparecer, volte à lista de extensões e ative **Modo do desenvolvedor**, conforme a [orientação oficial do Tampermonkey](https://www.tampermonkey.net/faq.php#Q209).
3. Com o Tampermonkey instalado, abra [Instalar ponte do WhatsApp](https://raw.githubusercontent.com/fschwaderer/transcriber/main/browser/whatsapp-transcriber-wa-bridge.user.js). Na tela do Tampermonkey, clique em **Instalar**.
4. Abra [Instalar painel do transcritor](https://raw.githubusercontent.com/fschwaderer/transcriber/main/browser/whatsapp-transcriber.user.js) e clique em **Instalar** novamente.
5. Se o navegador apenas mostrar o código: nessa página, pressione **Ctrl+A** e **Ctrl+C**. Clique no ícone de peça de quebra-cabeça ao lado da barra de endereços, abra **Tampermonkey → Criar novo script**, clique dentro do editor, pressione **Ctrl+A** e **Ctrl+V** e salve com **Ctrl+S**. Repita para o outro arquivo. Para instalar uma versão que você editou no computador, abra o arquivo correspondente da pasta `browser` no **Bloco de Notas** e copie dali o conteúdo completo. Os links acima instalam a versão publicada no GitHub, que pode ser diferente da sua cópia local.
6. No painel do Tampermonkey, confira se **WhatsApp Audio Transcriber - WA Bridge** e **WhatsApp Audio Transcriber** estão habilitados. São necessários **os dois**.
7. Abra [WhatsApp Web](https://web.whatsapp.com/). Se aparecer um QR Code, no celular Android abra **WhatsApp → ⋮ → Aparelhos conectados → Conectar um aparelho**; no iPhone, **WhatsApp → Configurações → Aparelhos conectados → Conectar um aparelho**. Aponte a câmera do celular para o código na tela do computador. Recarregue a página com **Ctrl+R** se já estava aberta.
8. Se o Tampermonkey pedir autorização para acessar **127.0.0.1**, permita. Esse endereço representa o seu próprio computador.

O painel **Transcritor** deve aparecer no WhatsApp e informar que o backend está conectado. “Backend” é apenas o programa local que faz a transcrição.

## 4. Fazer a primeira transcrição

1. Abra uma conversa que tenha um áudio recebido.
2. No painel **Transcritor**, clique em **Buscar áudios da conversa**.
3. Marque um áudio e clique em **Transcrever / retranscrever** (o número ao lado indica quantos áudios estão selecionados).
4. Aguarde o texto aparecer. **Na primeira vez, o programa baixa o modelo de reconhecimento de voz**, o que pode demorar vários minutos. Nas seguintes, ele reutiliza esse download.

Novos áudios recebidos também entram na fila automaticamente enquanto o WhatsApp Web e os scripts estiverem ativos. Apenas o servidor inicia com o Windows: **você ainda precisa abrir o navegador e entrar no WhatsApp Web**. O programa não abre o navegador nem entra na conta sozinho.

Para mensagens mais antigas, abra a conversa e use **Buscar mais antigos**. Cada busca consulta até 100 mensagens, incluindo texto, então um lote sem áudios não significa que o histórico terminou. O programa não recupera mídias apagadas ou indisponíveis no WhatsApp.

Você pode arrastar o cabeçalho do painel para mudar sua posição. O botão **↺**, no cabeçalho, restaura a posição original. A busca pode ser recolhida e ter sua altura ajustada com **−** e **+**. Clique na **engrenagem ⚙** para abrir as configurações em um painel centralizado, consultar o status, ver logs e limpar transcrições.

O ícone **Exportar conversa** fica no cabeçalho, logo após **↺**. A bolinha ao lado de **Transcritor** fica verde quando backend e ponte estão conectados, e vermelha quando há falha ou conexão pendente. Passe o mouse sobre ela para consultar o status completo do sistema, incluindo motor, modelo, solicitações, tempo ativo e versões.

## Configurações pela engrenagem

### Transcrição abaixo do áudio e atalho para os meus áudios

As transcrições aparecem também **abaixo do áudio correspondente na conversa**, para mensagens recebidas e enviadas. Enquanto o áudio está na fila ou sendo processado, o espaço mostra o andamento. O painel do Transcritor continua disponível. Ao rolar o histórico ou voltar à conversa, o texto reaparece quando aquela mensagem estiver visível, sem transcrever novamente.

A caixa de texto acompanha a largura do player de áudio, com até 24 pixels de folga. Ela mantém o alinhamento à esquerda para recebidos e à direita para enviados, quebra linhas e se adapta ao espaço disponível ao redimensionar a janela.

O card tem um cabeçalho com fundo verde claro e o título **Transcrição automática**, além de um espaço de 12 pixels abaixo para separar a próxima mensagem.

O texto fica em um bloco próprio da mensagem, fora do player de áudio. A versão **0.9.1** reconhece formatos alternativos dos identificadores da tela e usa a ponte **0.5.1** para confirmar correspondências quando necessário. Se a transcrição estiver no painel mas não na conversa, confira **⚙ → Na conversa**: ali aparece quantas transcrições foram associadas às mensagens visíveis. Atualize os dois scripts pelos links da etapa 3, recarregue o WhatsApp Web e transcreva um áudio com a conversa aberta; recarregar a página perde os resultados anteriores desta sessão.

No cabeçalho, clique em **Eu** para escolher se deseja transcrever os próprios áudios:

- **Eu verde (ativado):** permite transcrever áudios enviados por você, identificados como **Você**.
- **Eu desativado:** transcreve somente os recebidos. Os seus aparecem na busca, mas a seleção deles fica desabilitada. O TXT automático também respeita essa preferência.

A opção começa desativada e é salva pelo Tampermonkey neste navegador. Ativá-la permite transcrever novos áudios próprios; para áudios antigos, use a busca do painel ou o atalho TXT. A alteração não cancela áudios que já estão na fila nem apaga transcrições prontas.

O texto adicionado à conversa é **local, visível só neste navegador**: não envia mensagens, não altera o áudio original e não aparece para o outro participante. As transcrições ainda ficam apenas na sessão e são perdidas ao recarregar a página. Esta integração requer atualizar **os dois scripts**, painel **0.9.1** e ponte **0.5.1**, e recarregar o WhatsApp Web.

### Modelo, idioma e status

O botão **⚙** abre **Configurações** no centro da página, independentemente de onde o painel lateral estiver. Escolha o **modelo de transcrição** e o **idioma dos áudios** e clique em **Salvar alterações**. A seleção inclui tiny, base, small, medium, large-v3 e large-v3-turbo. Também é possível detectar o idioma automaticamente. Modelos maiores usam mais memória; a primeira transcrição com um modelo novo pode exigir download.

As preferências ficam em `server/.settings.json`, neste computador, e têm prioridade sobre modelo e idioma do `.env`. Elas são mantidas ao reiniciar. A troca do modelo encerra o motor anterior e carrega o novo no próximo áudio. Não é possível alterar as preferências durante uma transcrição; aguarde a fila terminar.

O mesmo painel reúne o status do backend, ponte, motor, modelo atual, dispositivo, solicitações pendentes e tempo ativo; versões do painel, ponte, WA-JS, backend, Node.js, Python e Whisper; e os controles de logs e limpeza. **Atualizar status** consulta novamente essas informações. Use **Fechar**, **Esc** ou clique fora para voltar ao WhatsApp.

As versões desta cópia são painel **0.9.1**, backend **0.2.0** e ponte **0.5.1**. Depois de atualizar os arquivos locais, reinicie o backend com `stop-transcriber.bat` e `start-transcriber.bat`, atualize o painel no Tampermonkey e recarregue o WhatsApp Web.

## Copiar a conversa e as transcrições sem baixar arquivo

**Atalho:** clique no ícone de **duas folhas**, ao lado do ícone de exportação no cabeçalho do Transcritor. Ele copia imediatamente as mensagens carregadas e as transcrições concluídas, sem abrir o painel. A confirmação aparece logo abaixo dos ícones; cole com **Ctrl+V**. Se ainda não buscou mensagens, o primeiro lote será carregado. Para incluir mais antigas, use o painel abaixo, que continua disponível.

1. Abra a conversa desejada no WhatsApp Web e clique no ícone **Exportar conversa**, no cabeçalho do Transcritor. O painel **Copiar ou exportar conversa** permite copiar sem gerar nenhum arquivo.
2. Clique em **Carregar mais antigas** para ampliar o trecho, ou em **Carregar máximo retroativo** para buscar todo o histórico que o WhatsApp Web disponibilizar. Aguarde a busca terminar; **Parar busca** mantém as mensagens já carregadas.
3. Para incluir os áudios em texto, clique em **Transcrever pendentes** e aguarde a fila terminar. Áudios ainda não transcritos serão identificados na cópia.
4. Clique em **Copiar conversa e transcrições**. A confirmação informa a quantidade de mensagens copiadas para a área de transferência.
5. Abra o destino (por exemplo, Bloco de Notas, Word ou outra conversa), clique no local onde deseja inserir o texto e pressione **Ctrl+V**.

A cópia inclui todas as mensagens carregadas até o clique, com remetentes, datas, horários e transcrições concluídas, em texto simples. Se nenhum histórico estiver carregado, o primeiro lote é buscado automaticamente. Para incluir mensagens mais antigas, carregue-as antes de copiar novamente. O WhatsApp Web pode disponibilizar apenas parte da conversa; o programa não recupera mensagens apagadas. A cópia substitui o conteúdo anterior da área de transferência.

## TXT por período pelo atalho

1. Abra a conversa individual ou grupo desejado e clique em **TXT**, ao lado do ícone de copiar no cabeçalho do Transcritor.
2. Antes de iniciar, escolha **Hoje**, **3 dias**, **7 dias**, **30 dias** ou **Tudo**. Clique em **Cancelar**, fora da janela ou pressione **Esc** para sair sem buscar nem baixar. Os dias incluem hoje, desde meia-noite no horário do computador até o momento da escolha: **3 dias** significa hoje e os dois dias anteriores. **Tudo** busca o máximo de histórico disponível.
3. Deixe essa conversa aberta. O programa busca as mensagens do período, transcreve somente os áudios pendentes desse trecho e aguarda a fila terminar. Transcrições já concluídas são reutilizadas. O progresso aparece abaixo dos ícones; conversas grandes podem demorar bastante. Ao alcançar mensagens anteriores ao período, a busca para.
4. Ao terminar, o arquivo TXT é baixado automaticamente, normalmente para **Downloads**. Ele contém remetentes, datas, horários, mensagens e transcrições do período escolhido em ordem cronológica, mesmo que outras mensagens mais antigas já estejam carregadas no painel. Cada nova execução também consulta as mensagens recentes. Se não houver mensagens no período, nenhum arquivo é baixado.

Durante a preparação, **TXT** vira **■**: clique novamente para cancelar o download automático. O histórico carregado é preservado e os áudios já na fila continuam sendo processados. Trocar de conversa cancela o download automático para não misturar contatos. Os controles manuais do painel continuam disponíveis após a operação.

O atalho trabalha com a **conversa aberta**, não com todas as conversas da conta. O máximo é limitado pelo histórico e pelas mídias que o WhatsApp Web disponibilizar. Se parte da busca ou alguma transcrição falhar, ele salva o trecho obtido e informa a limitação; áudios sem transcrição ficam identificados no arquivo. Sem mensagens disponíveis, nenhum arquivo é baixado.

## Exportar uma conversa com textos e áudios

Mantenha os dois scripts do Tampermonkey atualizados: nesta cópia, **WhatsApp Audio Transcriber 0.9.1** e **WA Bridge 0.5.1**. Após salvar os dois, recarregue o WhatsApp Web. Em **⚙ → Status do sistema**, o estado do backend aparece separado da ponte do WhatsApp; para buscar mensagens, deve aparecer **WhatsApp: ponte pronta (0.5.1)**. Uma ponte ausente ou ainda carregando é indicada nesse mesmo local.

Se aparecer **ponte sem resposta**, o painel não conseguiu se comunicar com o script do WhatsApp; isso não depende do Python. As versões acima usam eventos do documento para atravessar os contextos isolados do Tampermonkey. A busca mostra se a ponte recebeu o pedido e se já está consultando o histórico. Se não houver confirmação, ela encerra em cinco segundos e libera os botões para tentar novamente.

Depois de atualizar o programa, **atualize os dois scripts no Tampermonkey** pelos links da etapa 3 e recarregue o WhatsApp Web. Esta função não exige reinstalar Python ou Node.js.

1. Abra a conversa que deseja exportar, individual ou em grupo.
2. No cabeçalho, clique no ícone **Exportar conversa**, logo após **↺**. Todas as opções de busca e download ficam em um novo painel no centro da página. Fechar esse painel não apaga o histórico carregado nem interrompe a busca; use **Parar busca** para interrompê-la.
3. Clique em **Carregar mensagens** para buscar as últimas 100 mensagens. O botão passa a se chamar **Carregar mais antigas** e busca o próximo lote. Você também pode clicar diretamente em **Baixar PDF**, **Baixar TXT** ou **Baixar HTML**: se ainda não carregou mensagens, o primeiro lote é carregado automaticamente. Conversas sem áudios também podem ser exportadas.
4. Para buscar o máximo retroativo, clique em **Carregar máximo retroativo**. A busca continua em lotes até o WhatsApp não fornecer novas mensagens. O painel mostra a quantidade carregada. Isso pode demorar em conversas grandes.
5. Você pode clicar em **Parar busca**; o lote em andamento termina e o conteúdo já carregado fica disponível para exportar ou continuar depois. Se houver erro ou demora excessiva, as mensagens dos lotes anteriores também são preservadas.
6. Para incluir os áudios, clique em **Transcrever pendentes** e aguarde a fila terminar. **Retranscrever todos** refaz as transcrições dos áudios carregados.
7. Clique em **Baixar PDF**, **Baixar TXT** ou **Baixar HTML**. O PDF é gerado e baixado diretamente; você pode desmarcar **Incluir foto do contato no PDF, se disponível**. HTML abre no navegador e mantém a formatação; TXT abre no Bloco de Notas. Os arquivos normalmente ficam em **Downloads** (Windows+E → Downloads), ou na pasta que escolher ao salvar. O arquivo contém as mensagens carregadas e as transcrições concluídas até o clique.

O arquivo inclui **mensagens enviadas e recebidas**, em ordem cronológica, com data, hora, remetente e texto. Suas próprias mensagens aparecem como **Você**; nos grupos, aparece o nome do participante, ou o identificador se o nome não estiver disponível. Os horários usam o fuso do computador que faz a exportação.

Um arquivo TXT não tem formatação visual: os nomes aparecem como texto simples. Para nomes em negrito, escolha PDF ou HTML. Exemplo de conteúdo:

```text
[28/10/2026, 14:30:00] Ana
Olá! Podemos conversar amanhã?

[28/10/2026, 14:31:00] Você
Sim, às nove.

[28/10/2026, 14:32:00] Ana
[Áudio · 0:12] Combinado, até amanhã!
```

Os áudios incluem **somente as transcrições já concluídas nesta aba**. Para incluí-las, transcreva os áudios desejados antes de exportar. Buscar o histórico não transcreve todos os áudios automaticamente. Áudios sem transcrição são identificados como tal. No TXT e no HTML, imagens, vídeos e outros tipos continuam aparecendo como indicações, com legenda quando disponível.

### PDF com avatar, imagens e aparência de conversa

Ao clicar em **Baixar PDF**, o programa prepara o avatar do contato ou grupo e as mídias das mensagens carregadas. O PDF mostra mensagens recebidas à esquerda e enviadas à direita, fotos e legendas, figurinhas estáticas e as transcrições dos áudios com cabeçalho destacado. Vídeos aparecem como prévias estáticas quando o WhatsApp fornece uma miniatura; não são reproduzidos dentro do PDF. Imagens enviadas como documentos também entram quando são identificadas como imagem.

Antes de montar o PDF, o programa consulta novamente as mensagens mais recentes, incluindo respostas enviadas por você depois da última mensagem recebida. Essa atualização preserva o histórico antigo que você já carregou. Se outra busca estiver em andamento, aguarde terminar e clique novamente em **Baixar PDF**.

Mantenha a conversa aberta enquanto aparecer **Preparando imagens do PDF**. Essa etapa pode demorar conforme a quantidade de mídias. A foto visível no cabeçalho tem prioridade, com consulta à API de perfil como alternativa; desmarque **Incluir foto do contato no PDF, se disponível** para omiti-la. Se o Tampermonkey solicitar acesso aos domínios de imagem `whatsapp.net` ou `fbcdn.net` (incluindo `pps.whatsapp.net` e `mmg.whatsapp.net`), permita para preparar o avatar.

O avatar já visível no cabeçalho tem prioridade, incluindo quando é exibido como fundo de um elemento. A ponte pode ler essa imagem no contexto da própria página antes de tentar a API de perfil. Fotos dos domínios `whatsapp.net` e `fbcdn.net` também têm uma alternativa de carregamento pela extensão. Quando nenhuma alternativa funciona, a mensagem final informa o motivo após **Avatar indisponível**; esse texto ajuda a diagnosticar o caso.

As imagens são incorporadas ao PDF, sem precisar abrir links depois. São ajustadas para até 1280 pixels para equilibrar qualidade e tamanho do arquivo; cada mídia original pode ter até 25 MB. Se a imagem original não estiver disponível, uma prévia pode ser usada e será identificada. Mídias apagadas, protegidas ou indisponíveis são sinalizadas no PDF e no resultado da exportação, preservando as mensagens e legendas. O avatar também depende da disponibilidade e privacidade do contato. Trocar de conversa durante a preparação impede o download para evitar misturar contatos.

Mantenha a conversa aberta durante a busca. Para exportar outra conversa, use **Nova conversa**, abra a outra e carregue as mensagens. Não é possível misturar conversas na mesma busca. O máximo retroativo depende do que o WhatsApp Web disponibiliza e pode ser apenas parte da conversa; não recupera mensagens apagadas nem garante todo o histórico do celular. Ao recarregar a aba, o histórico carregado e as transcrições desta sessão são perdidos; os arquivos já baixados permanecem no computador.

## Usar no dia a dia

| O que você quer fazer | O que abrir na pasta do programa |
| --- | --- |
| Usar normalmente depois de entrar no Windows | Basta abrir o WhatsApp Web; o servidor inicia sozinho. |
| Iniciar o servidor manualmente | `start-transcriber.bat` |
| Parar o servidor agora | `stop-transcriber.bat` — interrompe transcrições em andamento. |
| Desativar o início com o Windows | `remover-inicializacao-automatica.bat` |
| Reativar o início com o Windows | `instalar-inicializacao-automatica.bat` |
| Reparar a instalação ou atualizar dependências | Pare o servidor e execute `instalar.bat` novamente. |

Desativar o início automático não encerra o servidor que já está ativo. Para isso, use também **stop-transcriber.bat**. Se você moveu a pasta, execute novamente **instalar.bat** no novo local para atualizar o atalho e recriar o ambiente Python caso necessário.

O início automático vale para o usuário que fez a instalação, ao entrar na conta do Windows. Não é um serviço ativo antes do login. O servidor inicia oculto e não reinstala dependências a cada login. Ao iniciar manualmente de novo, verifica se já está ativo para evitar duplicação.

## Se precisar instalar Python manualmente

**No caminho recomendado, você não precisa fazer isso.** Se houver um bloqueio no instalador automático:

1. Use a [página oficial do Python 3.13.17](https://www.python.org/downloads/release/python-31317/) ou [este instalador direto para Windows x64](https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe).
2. Escolha **Windows installer (64-bit)**. Não escolha 32-bit, ARM64, embeddable, pacote de código-fonte ou versão experimental/free-threaded.
3. No instalador, marque **Add python.exe to PATH**, mantenha **pip**, **venv** e o launcher **py** habilitados e clique em **Install Now**.
4. Para instalação manual por terminal, use **explicitamente `py -3.13`**, conforme os comandos abaixo. Apenas `python` pode apontar para outra versão.

A série usada neste projeto é **Python 3.13 de 64 bits**. Não baixe simplesmente “o Python mais recente”: uma versão mais nova pode não ter todas as bibliotecas de áudio prontas para Windows. As bibliotecas são instaladas como pacotes binários; não é necessário instalar Visual Studio nem compilar FFmpeg.

## Problemas comuns

| O que aconteceu | Como resolver |
| --- | --- |
| Dei dois cliques e não instalou | Extraia o ZIP primeiro. Confira se abriu `instalar.bat` da pasta que contém `server` e `scripts`. Leia a mensagem no final da janela. |
| Download falhou | Confira a internet e tente novamente. Redes corporativas podem bloquear Python.org, nodejs.org, PyPI ou Hugging Face; nesse caso, peça ajuda ao responsável pela rede. |
| Erro de DLL, `VCRUNTIME` ou motor Python não carrega | Instale o [Microsoft Visual C++ Redistributable x64 oficial](https://aka.ms/vs/17/release/vc_redist.x64.exe) e execute `instalar.bat` novamente. Esse componente pode pedir permissão de administrador. |
| Backend desconectado | Execute `start-transcriber.bat` e abra [a verificação local](http://127.0.0.1:3210/health). Se falhar, execute `instalar.bat`. Autorize `127.0.0.1` no Tampermonkey. |
| O painel não aparece | Confira se os dois scripts estão habilitados e se **Permitir scripts de usuário** está ativo nos detalhes da extensão. Recarregue o WhatsApp Web. |
| Acentos e ícones aparecem como `Ã`, `â` ou `ðŸ` | O código foi interpretado com outra codificação antes de ser instalado ou copiado. Substitua todo o conteúdo dos dois scripts existentes no Tampermonkey pelos arquivos corrigidos da pasta `browser`, salve com **Ctrl+S** e recarregue o WhatsApp Web. O painel **0.9.1** e a ponte **0.5.1** usam arquivos ASCII com escapes Unicode, preservando acentos e ícones mesmo ao copiar de editores que usam Windows-1252. Confira as versões em **⚙** e mantenha só uma cópia ativa de cada script. |
| O primeiro áudio demora muito | O modelo precisa ser baixado e carregado. Confira a internet e clique em **Logs** no painel. Cada pedido tem limite de 10 minutos; tente de novo se o download inicial exceder esse prazo. |
| O programa não iniciou com o Windows | Execute `instalar-inicializacao-automatica.bat` novamente. Confira se o aplicativo não foi desabilitado em **Configurações → Aplicativos → Inicialização** e se a pasta não foi movida. |
| Porta em uso / `EADDRINUSE` | Se a verificação local responder, o programa pode já estar ativo. Encerre a instância anterior com `stop-transcriber.bat`; se foi iniciada manualmente num terminal, use **Ctrl+C** nesse terminal. |
| Um áudio antigo não aparece | Abra a conversa correta e use **Buscar mais antigos**. A mídia precisa continuar disponível no WhatsApp. |

Para encontrar os arquivos de registro, pressione **Windows+R**, cole `%LOCALAPPDATA%\WhatsAppTranscriber` e pressione Enter. Consulte `server.log`, `server-error.log` e, se houver falha ao iniciar, `startup-error.log`. Eles ajudam a descobrir o erro; não publique logs sem revisar os dados pessoais.

## Atualizar ou remover

**Enviar a atualização do navegador por mensagem:** os arquivos [whatsapp-transcriber.user.txt](browser/whatsapp-transcriber.user.txt) (painel) e [whatsapp-transcriber-wa-bridge.user.txt](browser/whatsapp-transcriber-wa-bridge.user.txt) (ponte) contêm o código completo e atualizado, com proteção para acentos e ícones. Envie esses dois arquivos ao testador. Ele deve abrir cada `.txt`, copiar todo o conteúdo, substituir todo o código do script correspondente no Tampermonkey e salvar com **Ctrl+S**. Depois, deve recarregar o WhatsApp Web. Não é necessário renomear os arquivos nem criar scripts duplicados.

**Atualizar (instalação feita pelo ZIP):**

1. Na pasta atual do programa, dê dois cliques em **stop-transcriber.bat**.
2. [Baixe o ZIP novo](https://github.com/fschwaderer/transcriber/archive/refs/heads/main.zip) e extraia como na etapa 1.
3. Abra a pasta nova que contém `instalar.bat`, pressione **Ctrl+A** e **Ctrl+C**. Abra a pasta da instalação atual, pressione **Ctrl+V** e escolha **Substituir os arquivos no destino**. Copie para dentro da pasta atual; não crie outra pasta `transcriber-main` dentro dela. Preserve `server/.env` e `server/.settings.json`, se existirem: são suas configurações.
4. Dê dois cliques em **instalar.bat** na pasta atual e aguarde a confirmação de conclusão.
5. Abra os dois links de scripts da etapa 3 no navegador em que instalou o Tampermonkey e confirme **Atualizar** ou **Reinstalar**. Se estiver usando scripts editados localmente, abra cada script existente no painel do Tampermonkey, substitua todo o conteúdo pelo arquivo local e salve com **Ctrl+S**. Evite criar cópias duplicadas.
6. Recarregue o WhatsApp Web com **Ctrl+R**. Confira em **⚙ → Status do sistema** se as versões correspondem aos arquivos que instalou.

Baixar arquivos novos para o computador não atualiza sozinho os scripts já salvos no Tampermonkey. Executar apenas `instalar.bat` novamente também não baixa as alterações do projeto no GitHub.

**Remover:** execute `remover-inicializacao-automatica.bat`, depois `stop-transcriber.bat`, remova os dois scripts no Tampermonkey e apague a pasta do projeto. O Python dedicado pode ser removido em **Configurações → Aplicativos → Aplicativos instalados**: confira o local `%LOCALAPPDATA%\Programs\WhatsAppTranscriber\Python313` antes de remover para não desinstalar outro Python. Os registros ficam em `%LOCALAPPDATA%\WhatsAppTranscriber` e podem ser apagados separadamente.

## Privacidade e limitações

O áudio é obtido do WhatsApp e enviado ao servidor local em `127.0.0.1`. A transcrição é executada no computador com faster-whisper, sem API externa de transcrição. Instalar dependências, carregar WA-JS e as bibliotecas de PDF e baixar o modelo exigem internet. A integração usa uma biblioteca externa WA-JS e pode precisar de ajustes quando o WhatsApp Web mudar. Não é um produto oficial do WhatsApp.

Os resultados, o histórico carregado, a fila e os diagnósticos do painel ficam em memória e são perdidos ao recarregar a página. Os áudios são processados em memória, limitados a 25 MB por pedido. Não há banco de dados. A exportação PDF/TXT/HTML ocorre somente ao clicar no botão correspondente e contém dados da conversa; cuide do arquivo baixado. Revise as transcrições: a qualidade depende do áudio e do modelo.

## Informações para quem desenvolve

Os dois userscripts são distribuídos como **ASCII**, com caracteres acentuados e símbolos escritos como escapes JavaScript (`\u00e1`, por exemplo). A interface continua em português. Isso evita corrupção ao abrir o arquivo como Windows-1252 antes de copiar para o Tampermonkey. Após editar textos nesses arquivos, execute `node scripts/normalize-userscripts.mjs`; a suíte verifica que os arquivos continuam independentes da codificação. Não aplique essa conversão ao README, que permanece em UTF-8.

O mesmo comando sempre atualiza os dois `.user.txt` compartilháveis da pasta `browser`. Os testes conferem que cada `.txt` é idêntico ao `.user.js` correspondente, para evitar distribuir uma cópia antiga.

- `browser/whatsapp-transcriber-wa-bridge.user.js`: WA-JS, histórico e download do áudio.
- `browser/whatsapp-transcriber.user.js`: painel, fila e comunicação com o servidor.
- `server/src/index.js`: servidor HTTP Express.
- `server/python/faster_whisper_worker.py`: motor Python persistente.
- `scripts/install.ps1`: instalação, verificação e início automático.

Instalação manual, a partir da pasta do projeto, em PowerShell com Node.js 22 e Python 3.13 x64 instalados:

```powershell
Copy-Item server/.env.example server/.env  # somente se .env ainda nao existir
Set-Location server
npm.cmd ci
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r python/requirements.txt
npm.cmd start
```

A configuração padrão usa português (`TRANSCRIPTION_LANGUAGE=pt`), modelo `small`, CPU e `int8`. Edite `server/.env` e reinicie para aplicar mudanças. Os arquivos `.env`, ambientes, modelos e dependências não são publicados no GitHub. `WHISPER_PYTHON` permite definir outro executável; o padrão é `server/.venv/Scripts/python.exe`.

`GET /health` mostra saúde e estado do motor, `GET /diagnostics` mostra eventos e `POST /transcribe` recebe um arquivo `audio/*` no campo `audio` de um formulário multipart. `TRANSCRIPTION_PROVIDER=mock` retorna texto fixo para testar a integração sem carregar modelo; o uso normal é `faster-whisper`.

Mantenha `HOST=127.0.0.1` e `PORT=3210` para a instalação recomendada. Se mudar a porta, ajuste também os endereços no userscript. Os scripts de inicialização leem host e porta do `.env`. O modelo é baixado sob demanda para `server/models/.cache`.

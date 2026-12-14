# HARALD — Fonte consolidada do Console

Atualizado em 14/12/2026.

## Fonte única

O arquivo **Base_atendimento_HARALD.xlsx** do Google Drive (ID `1cpQ2mNn-9c2neXJ2Ev7r5_48zvIiwQWF`), aba **detalhado**, é a fonte operacional canônica. As outras abas não são somadas. O Controle Operacional é uma base complementar de fichas e dados cadastrais e precisa de conciliação manual para refletir mudanças de vínculo.

A publicação de 14/12 contém 694 vínculos: 381 horistas em 201 setores e 313 fixos. Esses números são uma fotografia, nunca constantes do produto.

O modelo, promotor, status, dias, frequência, endereço e nome do PDV vêm somente desta fonte. O arquivo original, sua estrutura, formatação e valores CLT não foram alterados. Cada publicação tem checksum SHA-256, linha de origem e células originais. A fonte publicada fica em harald_attendance_sources / harald_attendance_rows; o Console lê harald_attendance_console. As fontes antigas não são mais autoridade operacional.

CPF e dados pessoais continuam privados. Contatos e identificadores históricos somente enriquecem vínculos exatos e não substituem promotor ou frequência da nova fonte.

## Visualização

Consolidado / Só Horistas / Só CLT são filtros globais. Consolidado é a seleção inicial. O mapa detalha territórios; o cabeçalho informa o território usado pelos indicadores. Um vínculo é uma linha da planilha, não necessariamente uma loja física única. A mesma loja pode ter mais de um setor.

Vaga congelada e vaga aberta são distintas. Promotor informado só ocupa a loja quando a linha está ATIVO e o nome não é um marcador de vaga. Frequência zero permanece zero. Horas e deslocamento não constam desta base; não devem aparecer como zero medido. Dias de planejamento não comprovam execução ou check-in.

A aba de PDVs e dias também deriva da fonte consolidada. Lotes históricos do Involves permanecem armazenados, sem se sobrepor à fonte atual e sem alteração no sistema Involves.

## Sugestões

A tela e o servidor exigem exatamente a frequência vigente por loja: excesso, falta, duplicação de dias, dia inválido e frequência desconhecida bloqueiam a gravação. Para frequência zero, somente lista vazia é válida. O envio exige todas as lojas válidas. O erro identifica a loja, o setor e as quantidades.

O servidor confere o vínculo e a assinatura da fonte; se a base mudou durante o preenchimento, pede atualização. A conta é bloqueada na transação durante a gravação. Sugestões históricas não são reescritas: as que não conferem mais precisam ser revisadas. Identificações ambíguas não liberam acesso por aproximação.

O sincronizador `harald-drive-sync` consulta o mesmo arquivo do Drive a cada 5 minutos. Uma mudança de checksum publica um snapshot íntegro e ativa a nova versão em transação, após validar quantidade, setores, linhas, status e duplicidades. Falhas mantêm a versão anterior e ficam registradas em `harald_drive_sync_config`. O Console consulta a versão publicada e verifica sua revisão. O agendamento está em `cron.job` (`harald-drive-base-5min`).

## Verificações

Testes de contrato e privacidade, setores compartilhados, filtros por modelo, gráficos e mapa; testes da frequência exata e casos inválidos. A validação transacional do RPC cobre falta, excesso, assinatura desatualizada, lojas faltantes, frequência zero e sessão inválida, sem manter dados de teste.

## Indicadores executivos — revisão 30/11/2026

A dashboard diferencia: setor (código permanente), posição fechada (setor com ao menos um vínculo ATIVO com promotor válido), posição aberta (setor sem promotor com status VAGA OPEN), congelada (setor sem promotor e sem status VAGA OPEN, com status VAGA CONGELADA), e setor parcial (ocupado com vínculo aberto). A base não comprova que toda posição aberta esteja liberada para contratação. A contagem de promotores é de nomes normalizados distintos, calculada no servidor sobre o recorte autorizado, inclusive quando o perfil não pode ver nomes. Lojas distintas usam a combinação normalizada UF + cidade + nome + endereço, e não apenas código Involves (há códigos conflitantes). Loja com ao menos um vínculo ativo tem cobertura; a lista física permite abrir todos os vínculos. Vínculos e lojas não devem ser somados como se fossem a mesma unidade. A cobertura não comprova execução de visitas.

A publicação de 30/11 tinha 717 vínculos e permanece apenas como referência histórica. Os indicadores atuais são recalculados a partir do snapshot ativo.

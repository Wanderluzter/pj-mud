# Haze Maze

Motor de RPG de texto multiplayer por campanhas (um MUD). O Master define mundo, lore, classes, itens, fauna, flora, personagens e o comportamento da IA. O motor aplica todas as regras (dados, fome, combate, nível). A IA (OpenRouter) só narra, dentro das listas que o Master autorizou.

## Como rodar

Requer Node 18+ (testado no Node 22).

```bash
npm install
cp .env.example .env     # opcional: coloque sua OPENROUTER_API_KEY
npm start                # http://localhost:3000
```

Sem chave da OpenRouter o jogo funciona com narração local de reserva. Cada jogador também pode colar a própria chave na tela inicial ("AI narration"): ela fica só no navegador dele e vai junto apenas nos pedidos de narração.

## Como usar

1. Abra http://localhost:3000.
2. Para jogar, entre com o código `DEMO` (campanha de exemplo), crie seu personagem (nome + classe) e comece.
3. Para criar sua campanha, use "Criar campanha". Guarde a chave do Master, ela aparece uma única vez. Compartilhe o código de 6 letras com os jogadores.
4. No console do Master: abas World, Characters, Fauna & Flora, Items, Classes, AI Behavior (frequência de eventos, dificuldade, criatividade) e abas Custom.

## Publicar na Vercel

O repositório já vem pronto: `vercel.json` serve `public/` pela CDN e a API Express roda como função em `api/index.js`.

1. Na Vercel, **Add New > Project** e importe este repositório. Deixe o Framework Preset como **Other** e não mude build nem output (o `vercel.json` cuida disso).
2. Em **Storage** (ou Marketplace), crie um banco **Upstash Redis** (o plano gratuito basta) e conecte ao projeto. Isso cria as variáveis `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` (os nomes antigos `KV_REST_API_URL` e `KV_REST_API_TOKEN` também funcionam).
3. Faça o deploy (ou um Redeploy, se o primeiro foi antes do passo 2).

Por que o Redis: na Vercel cada pedido pode cair numa instância diferente e de vida curta, então a memória sozinha perderia campanhas e personagens, e os jogadores não se veriam. Com o Redis, o jogo carrega e salva a campanha e os personagens a cada pedido. Campanhas e personagens parados há 30 dias expiram. Sem as variáveis do Redis o jogo funciona como antes, em memória.

Não defina `OPENROUTER_API_KEY` na Vercel a não ser que queira pagar a narração de todos os visitantes. Sem ela, quem colar a própria chave tem narração por IA e os demais jogam com a narração local.

## Estrutura

- `app.js`: API Express (rotas)
- `server.js`: entrada local (`npm start`)
- `api/index.js`: entrada da Vercel
- `engine/`: regras do jogo, cliente OpenRouter, RNG, contexto por pedido (chave do jogador)
- `store/campaigns.js`: dados da campanha (em memória)
- `store/persistence.js`: armazenamento compartilhado opcional (Redis via REST)
- `world/`: dados da campanha DEMO
- `public/`: interface (HTML, CSS, JS)
- `SPEC.md`: especificação de arquitetura

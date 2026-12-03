# MUD (Ashwake campaign engine)

Motor de RPG de texto multiplayer por campanhas. O Master define mundo, lore, classes, itens, fauna, flora, personagens e o comportamento da IA. O motor aplica todas as regras (dados, fome, combate, nível). A IA (OpenRouter) só narra, dentro das listas que o Master autorizou.

## Como rodar

Requer Node 18+ (testado no Node 22).

```bash
npm install
cp .env.example .env     # edite e coloque sua OPENROUTER_API_KEY
npm start                # http://localhost:3000
```

Sem chave da OpenRouter o jogo funciona com narração local de reserva.

## Como usar

1. Abra http://localhost:3000.
2. Para jogar, entre com o código `DEMO` (campanha de exemplo), crie seu personagem (nome + classe) e comece.
3. Para criar sua campanha, use "Criar campanha". Guarde a chave do Master, ela aparece uma única vez. Compartilhe o código de 6 letras com os jogadores.
4. No console do Master: abas World, Characters, Fauna & Flora, Items, Classes, AI Behavior (frequência de eventos, dificuldade, criatividade) e abas Custom.

## Estrutura

- `server.js`: API Express
- `engine/`: regras do jogo, cliente OpenRouter, RNG
- `store/campaigns.js`: dados da campanha (em memória)
- `world/`: dados da campanha DEMO
- `public/`: interface (HTML, CSS, JS)
- `SPEC.md`: especificação de arquitetura

Os dados ficam em memória e se perdem ao reiniciar o servidor. O `package-lock.json` foi omitido e é gerado pelo `npm install`.

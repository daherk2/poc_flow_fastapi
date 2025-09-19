# FastAPI + React Flow POC

Aplicação de prova de conceito com **FastAPI** no backend e **React** (Vite) no frontend.
A interface permite construir fluxos usando [react-flow](https://reactflow.dev/) e sincronizá-los em tempo real através de WebSockets.

## Estrutura do projeto

```
.
├── backend/        # Aplicação FastAPI
└── frontend/       # Aplicação React + Vite
```

## Pré-requisitos

- Python 3.11+
- Node.js 18+

## Backend

Instale as dependências e execute o servidor FastAPI:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

O backend ficará disponível em `http://localhost:8000`.

### Endpoints

- `GET /flows` lista os fluxos em memória.
- `GET /flows/{flow_id}` retorna o estado completo do fluxo.
- `POST /flows/{flow_id}` atualiza o fluxo e envia o broadcast via WebSocket.
- `WS /ws/flows/{flow_id}` canal em tempo real para receber/enviar atualizações.

## Frontend

Instale as dependências, rode o ambiente de desenvolvimento ou o build:

```bash
cd frontend
npm install
npm run dev     # Ambiente de desenvolvimento em http://localhost:5173
# ou
npm run build   # Gera build de produção em frontend/dist
```

Por padrão o frontend espera que o backend esteja disponível em `http://localhost:8000`.
Você pode alterar os endpoints criando um arquivo `.env` na raiz do frontend com as variáveis:

```
VITE_API_BASE_URL=http://localhost:8000
VITE_WS_BASE_URL=http://localhost:8000
```

## Como usar

1. Inicie o backend (`uvicorn app.main:app --reload`).
2. Inicie o frontend (`npm run dev`).
3. Abra `http://localhost:5173` no navegador.
4. Selecione um fluxo existente ou informe um novo ID e clique em **Trocar fluxo**.
5. Adicione nodos, conecte-os e acompanhe as atualizações em tempo real abrindo a mesma página em outras abas ou navegadores.

O backend mantém os fluxos em memória apenas durante a execução da aplicação.

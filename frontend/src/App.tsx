import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  Connection,
  Controls,
  Edge,
  EdgeChange,
  MiniMap,
  Node,
  NodeChange,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges
} from "react-flow-renderer";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";
const WS_BASE_URL = import.meta.env.VITE_WS_BASE_URL ?? API_BASE_URL;

type FlowPayload = {
  flow_id?: string;
  nodes?: Node[];
  edges?: Edge[];
  updated_at?: string;
};

type ConnectionState = "connecting" | "open" | "closed";

function buildWsUrl(flowId: string): string {
  try {
    const url = new URL(WS_BASE_URL);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = `/ws/flows/${encodeURIComponent(flowId)}`;
    url.search = "";
    return url.toString();
  } catch (error) {
    console.error("Failed to parse WS_BASE_URL", error);
    return `ws://localhost:8000/ws/flows/${encodeURIComponent(flowId)}`;
  }
}

function normalizeNodes(nodes: Node[] | undefined): Node[] {
  return (nodes ?? []).map((node) => ({ ...node }));
}

function normalizeEdges(edges: Edge[] | undefined): Edge[] {
  return (edges ?? []).map((edge) => ({ ...edge }));
}

export default function App() {
  const [flowId, setFlowId] = useState("default");
  const [flowInput, setFlowInput] = useState("default");
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [connectionState, setConnectionState] = useState<ConnectionState>("closed");
  const [availableFlows, setAvailableFlows] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const syncAvailableFlows = useCallback(
    (flow: FlowPayload) => {
      if (!flow.flow_id) {
        return;
      }
      setAvailableFlows((current) => {
        if (current.includes(flow.flow_id as string)) {
          return current;
        }
        return [...current, flow.flow_id as string].sort();
      });
    },
    [setAvailableFlows]
  );

  const applyFlowState = useCallback(
    (flow: FlowPayload) => {
      const nextNodes = normalizeNodes(flow.nodes);
      const nextEdges = normalizeEdges(flow.edges);
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      syncAvailableFlows(flow);
      setLastUpdated(flow.updated_at ?? new Date().toISOString());
    },
    [setNodes, setEdges, syncAvailableFlows]
  );

  const sendFlowUpdate = useCallback(
    (nextNodes: Node[], nextEdges: Edge[]) => {
      const websocket = wsRef.current;
      if (!websocket || websocket.readyState !== WebSocket.OPEN) {
        return;
      }
      const payload: FlowPayload = {
        nodes: nextNodes,
        edges: nextEdges
      };
      websocket.send(
        JSON.stringify({
          type: "update_flow",
          flow: payload
        })
      );
    },
    []
  );

  const fetchFlowList = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/flows`);
      if (!response.ok) {
        throw new Error(`Falha ao carregar fluxos (${response.status})`);
      }
      const data: FlowPayload[] = await response.json();
      setAvailableFlows(data.map((item) => item.flow_id ?? "").filter(Boolean).sort());
    } catch (error) {
      console.error(error);
      setErrorMessage("Não foi possível carregar a lista de fluxos.");
    }
  }, []);

  const loadFlow = useCallback(
    async (id: string) => {
      setErrorMessage(null);
      try {
        const response = await fetch(`${API_BASE_URL}/flows/${encodeURIComponent(id)}`);
        if (!response.ok) {
          throw new Error(`Falha ao carregar o fluxo ${id}`);
        }
        const flow: FlowPayload = await response.json();
        applyFlowState(flow);
      } catch (error) {
        console.error(error);
        setErrorMessage("Não foi possível carregar o fluxo selecionado.");
        applyFlowState({ nodes: [], edges: [] });
      }
    },
    [applyFlowState]
  );

  useEffect(() => {
    fetchFlowList();
  }, [fetchFlowList]);

  useEffect(() => {
    let cancelled = false;
    setConnectionState("connecting");
    loadFlow(flowId);

    const ws = new WebSocket(buildWsUrl(flowId));
    wsRef.current = ws;

    ws.onopen = () => {
      if (cancelled) {
        return;
      }
      setConnectionState("open");
    };

    ws.onclose = () => {
      if (cancelled) {
        return;
      }
      setConnectionState("closed");
    };

    ws.onerror = (event) => {
      console.error("WebSocket error", event);
      setErrorMessage("Conexão WebSocket falhou.");
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === "flow_update" && message.flow) {
          applyFlowState(message.flow as FlowPayload);
        } else if (message.type === "error") {
          setErrorMessage(message.message ?? "Erro desconhecido do servidor");
        }
      } catch (error) {
        console.error("Falha ao processar mensagem", error);
      }
    };

    return () => {
      cancelled = true;
      setConnectionState("closed");
      ws.close();
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [flowId, loadFlow, applyFlowState]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      setNodes((current) => {
        const updated = applyNodeChanges(changes, current);
        nodesRef.current = updated;
        sendFlowUpdate(updated, edgesRef.current);
        return updated;
      });
    },
    [sendFlowUpdate]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      setEdges((current) => {
        const updated = applyEdgeChanges(changes, current);
        edgesRef.current = updated;
        sendFlowUpdate(nodesRef.current, updated);
        return updated;
      });
    },
    [sendFlowUpdate]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      setEdges((current) => {
        const updated = addEdge(connection, current);
        edgesRef.current = updated;
        sendFlowUpdate(nodesRef.current, updated);
        return updated;
      });
    },
    [sendFlowUpdate]
  );

  const addNode = useCallback(() => {
    const id = `node-${Date.now()}`;
    const newNode: Node = {
      id,
      data: { label: `Nodo ${nodesRef.current.length + 1}` },
      position: {
        x: Math.random() * 250,
        y: Math.random() * 250
      }
    };
    setNodes((current) => {
      const updated = [...current, newNode];
      nodesRef.current = updated;
      sendFlowUpdate(updated, edgesRef.current);
      return updated;
    });
  }, [sendFlowUpdate]);

  const resetFlow = useCallback(() => {
    const emptyNodes: Node[] = [];
    const emptyEdges: Edge[] = [];
    nodesRef.current = emptyNodes;
    edgesRef.current = emptyEdges;
    setNodes(emptyNodes);
    setEdges(emptyEdges);
    sendFlowUpdate(emptyNodes, emptyEdges);
  }, [sendFlowUpdate]);

  const connectionLabel = useMemo(() => {
    switch (connectionState) {
      case "open":
        return "Conectado";
      case "connecting":
        return "Conectando...";
      default:
        return "Desconectado";
    }
  }, [connectionState]);

  return (
    <main>
      <header>
        <h1>Construtor de Fluxos em Tempo Real</h1>
      </header>
      <div className="flow-container">
        <div className="controls">
          <label>
            Fluxo atual:
            <select
              value={flowId}
              onChange={(event) => {
                const selected = event.target.value;
                setFlowId(selected);
                setFlowInput(selected);
              }}
            >
              {availableFlows.length === 0 && <option value={flowId}>{flowId}</option>}
              {availableFlows.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          <input
            value={flowInput}
            onChange={(event) => setFlowInput(event.target.value)}
            placeholder="Novo ID de fluxo"
          />
          <button
            type="button"
            onClick={() => {
              if (!flowInput.trim()) {
                return;
              }
              setFlowId(flowInput.trim());
            }}
          >
            Trocar fluxo
          </button>
          <button type="button" onClick={addNode}>
            Adicionar nodo
          </button>
          <button type="button" onClick={resetFlow}>
            Limpar fluxo
          </button>
          <span className={`status ${connectionState === "open" ? "connected" : "disconnected"}`}>
            {connectionLabel}
          </span>
          {lastUpdated && <span className="status">Última atualização: {new Date(lastUpdated).toLocaleTimeString()}</span>}
        </div>
        {errorMessage && <div className="status disconnected">{errorMessage}</div>}
        <div className="flow-wrapper">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            fitView
          >
            <MiniMap />
            <Controls />
            <Background gap={16} color="#e2e8f0" />
          </ReactFlow>
        </div>
      </div>
    </main>
  );
}

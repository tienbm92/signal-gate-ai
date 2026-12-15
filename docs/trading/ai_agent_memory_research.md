# AI Agent Memory Systems Research (2025-2026)

> **Research Date**: 2026-02-09  
> **Purpose**: Find LOCAL-FIRST, SIMPLE memory system for multi-agent trading system  
> **Target**: Works with GitHub Models API (OpenAI-compatible endpoint)

---

## 📊 Master Comparison Table

| Project | Stars | Memory Types | Local-First | OpenAI Compatible | Complexity | Trading Fit | License |
|---------|-------|-------------|-------------|-------------------|-----------|-------------|---------|
| **mem0** | 46.9k ⭐ | Semantic, Episodic, User/Session/Agent | ✅ Self-hosted OSS | ✅ Native | 🟢 Low | ⭐⭐⭐⭐ | Apache 2.0 |
| **Letta (MemGPT)** | 21k ⭐ | Short-term, Long-term, Archival, Self-editing | ✅ Local server | ✅ OpenAI API | 🟡 Medium | ⭐⭐⭐ | Apache 2.0 |
| **CrewAI (built-in)** | 43.8k ⭐ | Short-term, Long-term, Entity, Contextual | ✅ ChromaDB + SQLite | ✅ Via embedder config | 🟢 Low | ⭐⭐⭐⭐⭐ | MIT |
| **LangGraph** | 24.5k ⭐ | Short-term (checkpoint), Long-term (Store), Semantic/Episodic/Procedural | ✅ SQLite/InMemory | ✅ Native | 🟡 Medium | ⭐⭐⭐⭐ | MIT |
| **AutoGen** | 54.4k ⭐ | Conversation history, teachable agent memory | ✅ Local | ✅ Native | 🟡 Medium | ⭐⭐⭐ | MIT |
| **ChromaDB** | 26k ⭐ | Vector store (semantic search) | ✅ Embedded/Local | N/A (storage layer) | 🟢 Low | ⭐⭐⭐ | Apache 2.0 |
| **Zep** | 4k ⭐ | Session, Fact extraction, Knowledge graph | ❌ Cloud-first (Zep Cloud) | ✅ | 🟡 Medium | ⭐⭐⭐ | BSL → Apache |
| **Griptape** | 2.5k ⭐ | Short-term, Long-term, Conversation | ✅ Local | ✅ OpenAI compatible | 🟢 Low | ⭐⭐⭐ | Apache 2.0 |
| **LightAgent** | 531 ⭐ | Memory + Tree-of-thought | ✅ Local | ✅ OpenAI/DeepSeek/Qwen | 🟢 Low | ⭐⭐⭐ | Open Source |

---

## 🔍 Detailed Analysis Per Project

### 1. Mem0 (Universal Memory Layer)
- **Repo**: [mem0ai/mem0](https://github.com/mem0ai/mem0) — **46,921 ⭐**
- **What it does**: Universal memory layer for AI agents. Automatically extracts, stores, and retrieves memories from conversations. Supports User, Session, and Agent-level memory.
- **Memory architecture**:
  - **Semantic memory**: Extracts facts/preferences from conversations → stored as embeddings
  - **Multi-level**: User memory (persists across sessions), Session memory (within conversation), Agent memory (agent's own knowledge)
  - Uses LLM to intelligently extract what's worth remembering
- **How it works**: `memory.add(messages, user_id=...)` → LLM extracts facts → stores in vector DB → `memory.search(query)` retrieves relevant memories
- **OpenAI compatible**: ✅ Native. Default LLM is `gpt-4.1-nano`. Supports any OpenAI-compatible endpoint
- **Local-first**: ✅ Self-hosted OSS version available. Use with local vector stores (Qdrant, Chroma, etc.) + any LLM
- **Complexity**: 🟢 Low — `pip install mem0ai`, 5 lines of code to get started
- **Trading fit**: Excellent for "when X happened, we decided Y, result was Z" patterns. Agents can search past decisions contextually.
- **Research highlight**: +26% accuracy over OpenAI Memory, 91% faster, 90% fewer tokens

### 2. Letta (formerly MemGPT)
- **Repo**: [letta-ai/letta](https://github.com/letta-ai/letta) — **21,022 ⭐**
- **What it does**: Platform for building stateful agents with advanced memory that can learn and self-improve. Pioneered the "LLM OS" concept where LLM manages its own memory.
- **Memory architecture**:
  - **Core memory**: Always in context (like working memory) — editable by agent
  - **Archival memory**: Long-term storage with search/retrieval (unlimited, vector-backed)
  - **Recall memory**: Conversation history with search
  - **Self-editing**: Agent can modify its own memory blocks via tool calls
- **How it works**: Agent has `memory_blocks` (e.g., "human" info, "persona" info). Agent calls `core_memory_append`, `core_memory_replace`, `archival_memory_insert`, `archival_memory_search` as tools.
- **OpenAI compatible**: ✅ Works with OpenAI API format. Recommends GPT-5.2 / Opus 4.5
- **Local-first**: ✅ Can run fully locally with local LLMs
- **Complexity**: 🟡 Medium — Requires running Letta server, more infrastructure than simple library
- **Trading fit**: Good for agents that need to self-evolve their strategies. Overkill for simple decision logging.

### 3. CrewAI (Built-in Memory System) ⭐ TOP RECOMMENDATION
- **Repo**: [crewAIInc/crewAI](https://github.com/crewAIInc/crewAI) — **43,820 ⭐**
- **What it does**: Multi-agent orchestration framework with **built-in memory system**
- **Memory architecture**:
  - **Short-Term Memory**: ChromaDB with RAG for current execution context
  - **Long-Term Memory**: SQLite3 for task results across sessions (persists!)
  - **Entity Memory**: RAG-based tracking of entities (people, assets, concepts)
  - **Contextual Memory**: Combines all above for coherent agent responses
  - **External Memory**: Pluggable — supports Mem0 OSS, custom storage
- **How it works**:
  ```python
  crew = Crew(
      agents=[...], tasks=[...],
      memory=True,  # That's it! Enables all memory types
      embedder={"provider": "ollama", "config": {"model": "mxbai-embed-large"}}
  )
  ```
- **Storage format** (macOS):
  ```
  ~/Library/Application Support/CrewAI/{project}/
  ├── short_term_memory/    # ChromaDB
  ├── long_term_memory/     # ChromaDB  
  ├── entities/             # ChromaDB
  └── long_term_memory_storage.db  # SQLite
  ```
- **OpenAI compatible**: ✅ Supports OpenAI, Azure OpenAI, Ollama (local), Cohere, HuggingFace embedders
- **Local-first**: ✅ Full local with Ollama embeddings — **zero cloud dependency**
- **Complexity**: 🟢 Very Low — `memory=True` is literally one parameter
- **Trading fit**: ⭐⭐⭐⭐⭐ **PERFECT**
  - Short-term: Current trading session context
  - Long-term: Historical trade decisions and outcomes (SQLite — queryable!)
  - Entity: Track assets, indicators, market conditions
  - Already a multi-agent framework — no separate agent orchestrator needed

### 4. LangGraph (State & Memory Management)
- **Repo**: [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) — **24,460 ⭐**
- **What it does**: Build resilient language agents as graphs. Provides sophisticated state management and memory.
- **Memory architecture**:
  - **Short-term (Checkpointer)**: Thread-scoped state persistence. Every graph step checkpointed automatically.
  - **Long-term (Store)**: Cross-session memory with custom namespaces. Supports semantic search.
  - **Semantic memory**: Store facts (user profiles, preferences, learned patterns)
  - **Episodic memory**: Store experiences as few-shot examples
  - **Procedural memory**: Self-modifying prompts/instructions
  - **Writing modes**: "Hot path" (in real-time) or "Background" (async)
- **How it works**:
  ```python
  from langgraph.store.memory import InMemoryStore
  store = InMemoryStore(index={"embed": embed_fn, "dims": 768})
  namespace = ("user_123", "trading_decisions")
  store.put(namespace, "trade-001", {"action": "long BTC", "result": "+5%", ...})
  items = store.search(namespace, query="profitable BTC trades")
  ```
- **Checkpointing options**: InMemory, SQLite, PostgreSQL
- **OpenAI compatible**: ✅ Native LangChain integration
- **Local-first**: ✅ SQLite checkpointer + InMemoryStore. Zero cloud needed.
- **Complexity**: 🟡 Medium — Powerful but requires understanding graph concepts
- **Trading fit**: ⭐⭐⭐⭐ Excellent for complex workflows. Namespace-based memory is great for organizing by strategy/asset/timeframe.

### 5. Microsoft AutoGen
- **Repo**: [microsoft/autogen](https://github.com/microsoft/autogen) — **54,391 ⭐**
- **What it does**: A programming framework for agentic AI. Supports multi-agent conversations.
- **Memory architecture**:
  - **Conversation memory**: Full message history between agents
  - **Teachable Agent**: Special agent type that remembers facts from conversations
  - **Custom memory**: Via community extensions (e.g., `AutoGen_EnhancedAgents` with `MemoryEnabledAgent`)
  - No sophisticated built-in memory layer (compared to CrewAI/mem0)
- **OpenAI compatible**: ✅ Native — designed for OpenAI API
- **Local-first**: ✅ Works with local LLMs
- **Complexity**: 🟡 Medium — Powerful but evolving API (v0.4 is current, breaking changes)
- **Trading fit**: ⭐⭐⭐ Good multi-agent conversations, but memory system is basic. Need external memory layer.

### 6. Zep (Memory Layer for AI Assistants)
- **Repo**: [getzep/zep](https://github.com/getzep/zep) — **4,044 ⭐**
- **What it does**: Memory layer with fact extraction, knowledge graphs, temporal awareness.
- **Memory architecture**:
  - **Session memory**: Conversation history with summarization
  - **Fact extraction**: Automatically extracts facts from conversations
  - **Knowledge graph**: Builds entity relationships
  - **Temporal awareness**: Understands time context of memories
- **OpenAI compatible**: ✅ Works with OpenAI API
- **Local-first**: ❌ **Primarily Zep Cloud (SaaS)**. OSS version exists but is legacy/limited.
- **Complexity**: 🟡 Medium
- **Trading fit**: ⭐⭐⭐ Good fact extraction, but cloud dependency is a dealbreaker for local-first.

### 7. ChromaDB (Vector Database)
- **Repo**: [chroma-core/chroma](https://github.com/chroma-core/chroma) — **26,031 ⭐**
- **What it does**: Open-source embedding database. Building block for memory, not a complete memory system.
- **Memory architecture**: Pure vector storage + search. You build memory semantics on top.
- **OpenAI compatible**: N/A — it's a storage layer, works with any embeddings
- **Local-first**: ✅ Fully embedded, runs in-process, no server needed
- **Complexity**: 🟢 Low — Used by CrewAI under the hood
- **Trading fit**: ⭐⭐⭐ Great building block. Already integrated into CrewAI.

### 8. Notable Smaller Projects

| Project | Stars | Key Feature |
|---------|-------|------------|
| [FinAI-Agent-RAG-Spark-Pipeline](https://github.com/Dellagi/FinAI-Agent-RAG-Spark-Pipeline) | 14 ⭐ | Trading-specific: Ollama + Spark + ChromaDB episodic memory |
| [mlx-agentic-trading-bot](https://github.com/vitorcalvi/mlx-agentic-trading-bot) | 0 ⭐ | MLX + hybrid memory (Weaviate + KuzuDB) for Binance Futures |
| [ContextLoom](https://github.com/danielckv/ContextLoom) | 36 ⭐ | Shared "brain" for multi-agent systems (DSPy + CrewAI + Redis) |
| [LightAgent](https://github.com/wanxingai/LightAgent) | 531 ⭐ | Lightweight: memory + tools + tree-of-thought, OpenAI/DeepSeek/Qwen |

---

## 🧠 Deep Dive: How Each Framework Handles Memory

### CrewAI Memory — How It Actually Works

```
┌─────────────────────────────────────────────────┐
│                    CrewAI Crew                    │
│  memory=True                                     │
│                                                   │
│  ┌─────────────┐  ┌──────────────┐               │
│  │  Agent A     │  │  Agent B      │              │
│  │  (Analyst)   │  │  (Trader)     │              │
│  └──────┬───────┘  └──────┬────────┘              │
│         │                  │                       │
│    ┌────▼──────────────────▼────┐                  │
│    │     Contextual Memory      │                  │
│    │  (combines all below)      │                  │
│    └────┬──────┬──────┬─────────┘                  │
│         │      │      │                            │
│    ┌────▼──┐┌──▼───┐┌─▼──────┐                    │
│    │Short  ││Long  ││Entity  │                    │
│    │Term   ││Term  ││Memory  │                    │
│    │(Chroma││(SQL  ││(Chroma │                    │
│    │ DB)   ││ite)  ││ DB)    │                    │
│    └───────┘└──────┘└────────┘                    │
└─────────────────────────────────────────────────┘
```

**Key behaviors**:
- Short-term: Stores current execution context. Agents recall relevant info during task execution.
- Long-term: After each crew run, task results are saved to SQLite. On subsequent runs, agents can recall what worked before.
- Entity: Tracks entities (e.g., "BTC", "RSI divergence") across tasks with relationships.
- All memory is **automatically injected** into agent prompts — no manual retrieval needed.

### LangGraph Memory — How It Actually Works

```
┌──────────────────────────────────────────────────┐
│              LangGraph State Graph                 │
│                                                    │
│   ┌─────────┐    ┌──────────┐    ┌──────────┐    │
│   │ Node A  │───▶│ Node B   │───▶│ Node C   │    │
│   └────┬────┘    └────┬─────┘    └────┬─────┘    │
│        │              │               │           │
│   ┌────▼──────────────▼───────────────▼──────┐   │
│   │           Checkpointer (SQLite)           │   │
│   │     Thread-scoped state snapshots         │   │
│   │     (short-term / within-session)         │   │
│   └──────────────────────────────────────────┘   │
│                                                    │
│   ┌──────────────────────────────────────────┐   │
│   │        Store (InMemory / PostgreSQL)      │   │
│   │   Namespace-based long-term memory        │   │
│   │   Cross-thread, cross-session             │   │
│   │                                            │   │
│   │   ("user_1", "trades") → [trade memories] │   │
│   │   ("agent", "strategies") → [strategies]  │   │
│   └──────────────────────────────────────────┘   │
└──────────────────────────────────────────────────┘
```

**Key behaviors**:
- Checkpointer: Every node execution creates a checkpoint. Can rewind/replay.
- Store: Key-value + semantic search across namespaces. Agents read/write in node functions.
- Memory writing: "Hot path" (during execution) or "Background" (async post-processing).

### AutoGen Memory — How It Actually Works

- **Basic**: Conversation messages stored in `ConversableAgent.chat_messages`
- **Teachable Agent**: Wraps a vector DB (Chroma) to store "memos" (fact + insight pairs)
- **No built-in structured memory** — relies on conversation history
- Community has built enhanced agents (e.g., `MemoryEnabledAgent`) but not officially supported

---

## 🎯 Recommendation for Your Trading System

### Context: What You Need
1. ✅ Remember past trade decisions (what worked, what didn't)
2. ✅ Learn from experience ("when X → decided Y → result Z")
3. ✅ Share knowledge between agents
4. ✅ Efficient context storage/retrieval
5. ✅ LOCAL-FIRST, no cloud dependency
6. ✅ Works with GitHub Models API (OpenAI-compatible)
7. ✅ SIMPLE to integrate

### 🏆 WINNER: CrewAI with Built-in Memory + Ollama Embeddings

**Why CrewAI wins:**

| Criteria | CrewAI Score |
|----------|-------------|
| Local-first | ✅ ChromaDB (embedded) + SQLite — zero external services |
| Simplicity | ✅ `memory=True` — one parameter |
| Multi-agent | ✅ Built-in — it IS a multi-agent framework |
| OpenAI compatible | ✅ Works with any OpenAI-compatible API |
| Memory types | ✅ Short-term + Long-term + Entity + Contextual |
| Knowledge sharing | ✅ All agents share the same memory store |
| Learning from experience | ✅ Long-term memory persists across runs |
| Trading patterns | ✅ Entity memory tracks assets/indicators |
| Production ready | ✅ 43k+ stars, active development |

### Recommended Configuration for katfather_trade

```python
from crewai import Crew, Agent, Task, Process, LLM

# GitHub Models API (OpenAI-compatible)
llm = LLM(
    model="openai/gpt-4o",
    api_key="your-github-models-token",
    base_url="https://models.inference.ai.azure.com"
)

# Local embeddings — zero cloud dependency for memory
crew = Crew(
    agents=[market_analyst, risk_manager, trade_executor],
    tasks=[analyze_task, risk_task, execute_task],
    process=Process.sequential,
    memory=True,                    # Enable all memory types
    embedder={
        "provider": "ollama",       # LOCAL embeddings
        "config": {
            "model": "mxbai-embed-large",
            "url": "http://localhost:11434/api/embeddings"
        }
    },
    verbose=True
)

# Run — memories persist to disk automatically
result = crew.kickoff()

# On next run, agents remember past decisions!
result2 = crew.kickoff()  # Agents have access to all prior context
```

### 🥈 RUNNER-UP: Mem0 OSS (if you need standalone memory)

Use Mem0 if you want to decouple memory from the agent framework:

```python
from mem0 import Memory

# Configure for local-only operation
config = {
    "vector_store": {
        "provider": "chroma",
        "config": {"path": "./trading_memory"}
    },
    "llm": {
        "provider": "openai",
        "config": {
            "api_key": "github-models-token",
            "base_url": "https://models.inference.ai.azure.com",
            "model": "gpt-4o"
        }
    }
}

memory = Memory.from_config(config)

# Store trade decision
memory.add(
    "Went long BTC at $95k based on RSI divergence. "
    "Result: +3.2% profit in 4 hours.",
    user_id="trade_agent",
    metadata={"asset": "BTC", "strategy": "RSI_divergence", "result": "profit"}
)

# Later, retrieve relevant experiences
results = memory.search("BTC RSI divergence setup", user_id="trade_agent")
```

### 🥉 THIRD: LangGraph (if you need complex workflow graphs)

Use LangGraph if your trading system has complex conditional flows (e.g., human-in-the-loop, multi-step approval):

```python
from langgraph.graph import StateGraph
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.store.memory import InMemoryStore

# Persistent checkpointing
checkpointer = SqliteSaver.from_conn_string("trading.db")

# Long-term cross-session memory
store = InMemoryStore(index={"embed": embedding_fn, "dims": 768})

graph = StateGraph(TradingState)
graph.add_node("analyze", analyze_market)
graph.add_node("decide", make_decision)
graph.add_node("execute", execute_trade)
# ... add edges

app = graph.compile(checkpointer=checkpointer, store=store)
```

---

## 📋 Best Practices for AI Agent Memory in Production

### 1. Memory Layer Design
```
Trading Memory Architecture:
├── Short-term (session): Current market state, active positions
├── Long-term (persistent): Historical trade outcomes, learned patterns
├── Episodic: "When RSI < 30 + volume spike → went long → +5%"
├── Semantic: "BTC is correlated with ETH", "Funding rate > 0.05 = overheated"
└── Procedural: Agent's evolving trading rules/strategies
```

### 2. Trading-Specific Memory Schema
```json
{
  "trade_id": "T-2026-0209-001",
  "timestamp": "2026-02-09T10:30:00Z",
  "asset": "BTC/USDT",
  "setup": "RSI divergence on 4H + volume confirmation",
  "decision": "LONG",
  "entry": 97500,
  "exit": 100200,
  "result_pct": 2.77,
  "result_label": "WIN",
  "lesson": "RSI divergence works best when funding rate is negative",
  "confidence_was": 0.72,
  "should_have_been": 0.85,
  "market_regime": "trending_up"
}
```

### 3. Implementation Priority
1. **Phase 1**: CrewAI with `memory=True` + Ollama embeddings (1 day setup)
2. **Phase 2**: Add custom trade memory schema (structured SQLite queries)
3. **Phase 3**: Add Mem0 as external memory for cross-system knowledge
4. **Phase 4**: Implement episodic replay (feed best/worst trades as few-shot examples)

### 4. Key Principles
- **Always persist**: Use SQLite/ChromaDB, never in-memory only
- **Structure your memories**: Schema > free text for trading decisions
- **Separate concerns**: Short-term (session context) ≠ Long-term (learned patterns)
- **Decay old memories**: Weight recent experiences higher in retrieval
- **Version your memory**: Track how strategies evolve over time
- **Local-first**: Never depend on cloud for memory (latency kills trading)

---

## 🔑 Summary Decision Matrix

| If you need... | Use this |
|---------------|----------|
| Simple multi-agent + memory | **CrewAI** (`memory=True`) |
| Standalone memory layer | **Mem0** (self-hosted) |
| Complex workflow graphs | **LangGraph** (checkpointer + store) |
| Self-editing agent memory | **Letta** (agent manages own memory) |
| Just vector search | **ChromaDB** (embedded) |
| Enterprise/cloud memory | **Zep Cloud** (not recommended for local-first) |

### Final Answer: **Start with CrewAI `memory=True` + Ollama embeddings.** 
It gives you everything needed with zero cloud dependency, one-line setup, and native multi-agent support. Add Mem0 OSS later if you need a standalone memory API layer.

import type { Project } from './types';

/**
 * All projects. To add one, append an entry below (and put its images in
 * `content/images/<slug>/`, imported statically). Its card, filter chips,
 * case-study page (/projects/<slug>), Open Graph image and sitemap entry are
 * generated automatically.
 *
 * Example with images:
 *   import myCover from './images/my-project/cover.png';
 *   { slug: 'my-project', ..., cover: { src: myCover, alt: 'Dashboard of …' } }
 */
export const projects = [
  {
    slug: 'agentic-enterprise-knowledge-platform',
    title: 'Agentic Enterprise Knowledge Platform',
    year: 2026,
    summary:
      'An Agentic RAG platform that grounds LLM responses in enterprise content through a five-stage LangGraph workflow.',
    built: [
      'Built an Agentic RAG platform with 5 workflow stages — query analysis, retrieval, reasoning, validation, and LLM response generation — using LangGraph.',
      'Integrated 7 AI/search capabilities — Azure AI Search, hybrid retrieval, embeddings, reranking, tool calling, structured outputs, and Azure OpenAI — to ground LLM responses in enterprise content.',
      'Added 7 reliability components — PostgreSQL persistence, Redis caching, conversation state, retries, timeouts, structured logging, and asynchronous execution — for agent workflows.',
    ],
    details: [
      {
        heading: 'Workflow stages',
        items: ['Query analysis', 'Retrieval', 'Reasoning', 'Validation', 'LLM response generation'],
      },
      {
        heading: 'AI & search capabilities',
        items: [
          'Azure AI Search',
          'Hybrid retrieval',
          'Embeddings',
          'Reranking',
          'Tool calling',
          'Structured outputs',
          'Azure OpenAI',
        ],
      },
      {
        heading: 'Reliability components',
        items: [
          'PostgreSQL persistence',
          'Redis caching',
          'Conversation state',
          'Retries',
          'Timeouts',
          'Structured logging',
          'Asynchronous execution',
        ],
      },
    ],
    tech: ['Python', 'LangGraph', 'FastAPI', 'Azure OpenAI', 'PostgreSQL', 'Redis', 'Azure AI Search'],
    featured: true,
  },
  {
    slug: 'ai-sre-incident-response-agent',
    title: 'AI SRE Incident Response Agent',
    year: 2026,
    summary:
      'An AI SRE agent that correlates logs, metrics, alerts, deployments and historical incidents to identify probable root causes.',
    built: [
      'Developed an AI SRE agent correlating 5 incident data sources — logs, metrics, alerts, deployments, and historical incidents — to identify probable root causes.',
      'Orchestrated 5 incident-response stages — classification, evidence collection, hypothesis generation, validation, and remediation recommendations — using LangGraph.',
      'Enabled 6 operational capabilities — tool access, Redis-backed state, asynchronous execution, retries, timeouts, and structured logging — with human approval for remediation actions.',
    ],
    details: [
      {
        heading: 'Incident data sources',
        items: ['Logs', 'Metrics', 'Alerts', 'Deployments', 'Historical incidents'],
      },
      {
        heading: 'Incident-response stages',
        items: [
          'Classification',
          'Evidence collection',
          'Hypothesis generation',
          'Validation',
          'Remediation recommendations',
        ],
      },
      {
        heading: 'Operational capabilities',
        items: [
          'Tool access',
          'Redis-backed state',
          'Asynchronous execution',
          'Retries',
          'Timeouts',
          'Structured logging',
        ],
      },
    ],
    tech: ['Python', 'LangGraph', 'FastAPI', 'LLMs', 'Redis', 'Docker'],
    featured: true,
  },
] satisfies Project[];

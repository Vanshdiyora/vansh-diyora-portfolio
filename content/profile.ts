import type { Profile } from './types';

/**
 * All personal details shown on the site. Edit this file to update the
 * portfolio — every section reads from it.
 */
export const profile = {
  name: 'Vansh Diyora',
  initials: 'VD',
  role: 'Software Engineer',
  focus: ['Backend services', 'Generative AI', 'Enterprise search', 'Agentic AI'],
  tagline:
    'I build backend services, enterprise search and agentic AI systems that ground LLM responses in enterprise content.',
  about: [
    'I’m a software engineer building backend services, Generative AI applications, enterprise search and Agentic AI systems with Python, C#, FastAPI, Azure OpenAI, Azure AI Search, PostgreSQL, Redis and Microsoft Fabric.',
    'At MAQ Software I develop backend services and REST APIs in C# across document processing, enterprise search and AI-powered workflows — from pipelines that ingest, enrich and index enterprise content in Azure AI Search to RAG responses generated with Azure OpenAI.',
    'My work spans REST APIs, RAG, LLM applications, LangGraph, LangChain, tool calling, asynchronous processing, cloud development and observability.',
    'I studied Computer Science and Engineering at Nirma University and hold Microsoft certifications in Azure development (AZ-204) and Microsoft Fabric (DP-700, DP-600).',
  ],
  location: 'Mumbai, India',
  email: 'vanshadiyora@gmail.com',
  links: {
    github: 'https://github.com/Vanshdiyora',
    linkedin: 'https://www.linkedin.com/in/vansh-diyora-263996221/',
  },
  resume: {
    href: '/resume/Vansh-Diyora-Resume.pdf',
    fileName: 'Vansh-Diyora-Resume.pdf',
  },
  photo: null,
  skills: [
    { name: 'Languages', skills: ['Python', 'C#', 'SQL'] },
    {
      name: 'AI / LLM',
      skills: [
        'Generative AI',
        'LLMs',
        'Azure OpenAI',
        'OpenAI APIs',
        'RAG',
        'Prompt Engineering',
        'LLM Evaluation',
      ],
    },
    {
      name: 'Agentic AI',
      skills: [
        'LangGraph',
        'LangChain',
        'AI Agents',
        'Agentic AI',
        'Multi-Agent Systems',
        'Tool Calling',
        'Function Calling',
        'MCP',
      ],
    },
    {
      name: 'Search',
      skills: [
        'Azure AI Search',
        'Embeddings',
        'Vector Search',
        'Semantic Search',
        'Hybrid Search',
        'Reranking',
        'Enterprise Search',
      ],
    },
    {
      name: 'Backend',
      skills: [
        'FastAPI',
        'REST APIs',
        'WebSockets',
        'Microservices',
        'Asynchronous Processing',
        'JWT',
        'API Integration',
      ],
    },
    {
      name: 'Databases',
      skills: [
        'PostgreSQL',
        'Redis',
        'SQL',
        'Azure Table Storage',
        'Vector Databases',
        'Database Design',
        'Query Optimization',
      ],
    },
    {
      name: 'Cloud / DevOps',
      skills: [
        'Microsoft Azure',
        'AWS',
        'Docker',
        'CI/CD',
        'Azure Key Vault',
        'Monitoring',
        'Logging',
        'Observability',
      ],
    },
    {
      name: 'Engineering',
      skills: [
        'Data Structures',
        'Algorithms',
        'System Design',
        'Distributed Systems',
        'OOP',
        'Testing',
        'Git',
        'Linux',
        'Debugging',
      ],
    },
    {
      name: 'Data Engineering',
      skills: ['Microsoft Fabric', 'ETL', 'Data Pipelines', 'Data Transformation', 'Data Validation'],
    },
  ],
  experience: [
    {
      company: 'MAQ Software Pvt. Ltd.',
      role: 'Software Engineer I',
      location: 'Mumbai, India',
      start: '2025-07',
      end: null,
      highlights: [
        'Develop backend services and REST APIs in C# across 3 core areas: document processing, enterprise search, and AI-powered workflows.',
        'Engineered 4-stage document-processing pipelines to ingest, transform, enrich, and index enterprise content using Azure AI Search.',
        'Integrated Azure OpenAI with 2 retrieval capabilities, search and ranking, to generate context-aware LLM responses grounded in enterprise content using RAG.',
        'Strengthened 6 reliability and security capabilities: Azure Table Storage, Key Vault, structured logging, validation, exception handling, and monitoring, with asynchronous processing for cloud workloads.',
      ],
    },
    {
      company: 'MAQ Software Pvt. Ltd.',
      role: 'Associate Software Engineer',
      location: 'Noida, India',
      start: '2025-01',
      end: '2025-06',
      highlights: [
        'Optimized SQL queries and stored procedures across 4 workload areas: backend data processing, analytics, reporting, and business intelligence.',
        'Developed 3-stage ETL pipelines in Microsoft Fabric to ingest, transform, and validate large-scale structured datasets.',
        'Built backend components across 3 enterprise areas: reporting, analytics, and data processing, while investigating production issues through root-cause analysis.',
      ],
    },
  ],
  education: [
    {
      institution: 'Nirma University',
      degree: 'Bachelor of Technology in Computer Science and Engineering',
      location: 'Ahmedabad, Gujarat, India',
      startYear: 2021,
      endYear: 2025,
    },
  ],
  certifications: [
    {
      code: 'AZ-204',
      name: 'Microsoft Certified: Azure Developer Associate',
      issuer: 'Microsoft',
      date: '2025-11',
    },
    {
      code: 'DP-700',
      name: 'Microsoft Certified: Fabric Data Engineer Associate',
      issuer: 'Microsoft',
      date: '2025-05',
    },
    {
      code: 'DP-600',
      name: 'Microsoft Certified: Fabric Analytics Engineer Associate',
      issuer: 'Microsoft',
      date: '2025-02',
    },
  ],
  competitive: [
    {
      platform: 'LeetCode',
      maxRating: 1709,
      solved: '150+',
      focus: ['Data structures', 'Algorithms', 'Dynamic programming', 'Graphs', 'Optimization'],
    },
    {
      platform: 'Codeforces',
      maxRating: 1244,
      title: 'Pupil',
      solved: '156+',
      focus: ['Data structures', 'Algorithms', 'Graph algorithms'],
    },
  ],
} satisfies Profile;

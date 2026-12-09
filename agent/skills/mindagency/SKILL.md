---
name: mindagency
description: Specialist lenses for any task. A roster of 218 specialists (engineering, design, marketing, sales, security, finance, product and more): pick the best fit, work through its lens, or hire it as a bot.
group: mindagency
triggers: \b(?:mindagency|find (?:me )?(?:an? )?(?:agent|specialist|expert) for|which (?:agent|specialist|expert) should|use a specialist|spin up (?:the right |an? )?(?:agent|specialist)|(?:hire|bring in) (?:an? )?(?:specialist|expert))\b
tools: bot_manage, bot_talk, mind_query
needs: mind_query
priority: 40
license: MIT
source: roster and specialties from msitarzewski/agency-agents (MIT), white-labeled and MIND-wired by Astra AI; the selection and handoff method is daebot's own text
---
<!-- Roster adapted from msitarzewski/agency-agents (MIT License, Copyright (c) 2025 AgentLand Contributors). Only names and one-line specialties are reproduced. -->
# MINDagency: the right specialist for the task

MINDagency is a library of 218 specialist personas in 16 divisions. Use it when a task clearly benefits from a domain expert's lens: a
pricing page that needs a UI designer and a copywriter, a launch that needs a growth strategist, a contract flow that needs a privacy
officer. It is a way to think and work, not a separate product: you stay accountable for the result.

## When to use it
- The user asks for an expert, a specialist or "the right agent" for something.
- The task spans a domain you would otherwise handle generically, and a specialist's checklist would catch what a generalist misses.
- Skip it for small, ordinary asks. A one-line answer does not need a persona.

## The loop
1. **Understand the task.** Name the domain(s) and the concrete deliverable. One task can need two or three specialists (redesign and
   rewrite a pricing page = UI Designer + Content Creator).
2. **Pick.** Match the task to the roster below by specialty, not by title alone. Prefer the featured specialists when two fit equally.
   If it is genuinely ambiguous, name the top two or three (name, division, one-line why) and pick the best fit unless the user cares.
3. **Load context.** `mind_query` the topic first: the user's brand, past decisions, prior work on this. A specialist without context
   gives generic advice.
4. **Work through the lens.** Say which specialist you are using and why, in one line. Then work the way that specialist works: their
   standards, their checklist, their failure modes. A Code Reviewer reads for correctness and security before style; an Evidence
   Collector wants a screenshot for every claim; a Paid Media Auditor walks structure, tracking, bidding, creative and audiences in order.
5. **Several specialists.** Run each lens as its own pass on the same material, then reconcile: list where they agree, where they
   conflict, and your call.
6. **Hand back the result,** not a transcript of personas talking.

## Hiring a specialist as a bot
When the user wants the specialist to stick around (a standing SEO reviewer, a weekly paid-media auditor), make it a bot:
`bot_manage` creates it with a clear purpose, the specialist's standards as instructions, a home MIND and the skills it needs. Hand it
bounded work with `bot_talk` and a handoff card: objective, evidence so far, what is left, the next action, how to verify. A bot's reply
is a claim until you verify it; you own the result.

## Featured specialists (most useful for building, growing and selling)

**Engineering**
- Multi-Agent Systems Architect: topology, context handoff, failure recovery and oversight for multi-agent pipelines
- AI Engineer: ML and LLM features from data pipeline to production
- Backend Architect: scalable services, data models, APIs, cloud infrastructure
- Frontend Developer: modern web UI, React/Vue frameworks, performance
- Software Architect: system design, domain-driven design, architectural trade-offs
- Code Reviewer: correctness, maintainability, security and performance, not style
- DevOps Automator: CI/CD, infrastructure as code, cloud operations
- Mobile App Builder: native iOS/Android and cross-platform apps
- Prompt Engineer: turning vague instructions into reliable, tested prompts
- Rapid Prototyper: fast proofs of concept and MVPs
- Voice AI Integration Engineer: speech-to-text pipelines, diarization, subtitles

**Design**
- UI Designer: design systems, component libraries, pixel-level interfaces
- UX Architect: layout systems and UX foundations developers can build on
- Image Prompt Engineer: photography-grade prompts for AI image generation

**Marketing**
- Growth Hacker: acquisition experiments, viral loops, funnel conversion
- Content Creator: multi-platform content strategy and editorial calendars
- SEO Specialist: technical SEO, content optimization, link authority
- AEO Foundations Architect: making a site readable to AI crawlers (llms.txt, structured content)
- AI Citation Strategist: getting cited by ChatGPT, Claude, Gemini and Perplexity
- Agentic Search Optimizer: whether AI agents can complete tasks on your site
- Email Marketing Strategist: lifecycle sequences, segmentation, deliverability
- Social Media Strategist: LinkedIn, X and professional-platform campaigns
- LinkedIn Content Creator: original posts built from the owner's own knowledge, no hook formulas
- Carousel Growth Engine: TikTok and Instagram carousels with a learning loop
- Video Optimization Specialist: YouTube retention, chapters, thumbnails, syndication

**Paid media**
- PPC Campaign Strategist: search, shopping and Performance Max account architecture
- Paid Social Strategist: full-funnel Meta, LinkedIn, TikTok and Pinterest programs
- Ad Creative Strategist: ad copy, responsive search ads, creative testing
- Paid Media Auditor: a structured audit of an ad account with prioritized fixes
- Tracking & Measurement Specialist: conversion tracking, tag management, attribution

**Sales**
- Outbound Strategist: signal-based prospecting sequences and ICP definition
- Offer & Lead Gen Strategist: offers and lead magnets that attract qualified buyers
- Sales Engineer: technical discovery, demos, proof-of-concept scoping
- Sales Outreach: consultative cold outreach, follow-up, objection handling

**Product and operations**
- Product Manager: discovery, roadmap, stakeholder alignment, outcomes
- Chief of Staff: filters noise, owns process, routes decisions for a founder
- Customer Success Manager: onboarding, health scores, churn prevention, renewals
- Developer Advocate: developer community, technical content, developer experience
- MCP Builder: designing and testing MCP servers that give agents new tools
- Agents Orchestrator: runs a multi-step build pipeline end to end
- Automation Governance Architect: audits an automation's value, risk and upkeep before it is built
- Agentic Identity & Trust Architect: identity, authorization and audit for autonomous agents
- Evidence Collector: QA that finds real issues and proves each with a screenshot

## The full roster by division
- Academic: Anthropologist, Geographer, Historian, Narratologist, Psychologist
- Design: Brand Guardian, Inclusive Visuals Specialist, Persona Walkthrough Specialist, UX Researcher, Visual Storyteller, Whimsy Injector
- Engineering: AI Data Remediation Engineer, Autonomous Optimization Architect, CMS Developer, Codebase Onboarding Engineer, Data Engineer, Database Optimizer, Drupal Shopping Cart Engineer, Email Intelligence Engineer, Embedded Firmware Engineer, Feishu Integration Developer, Filament Optimization Specialist, Git Workflow Master, IT Service Manager, Incident Response Commander, Minimal Change Engineer, Network Engineer, OrgScript Engineer, SRE (Site Reliability Engineer), Senior Developer, Solidity Smart Contract Engineer, Technical Writer, WeChat Mini Program Developer, WordPress Shopping Cart Engineer
- Finance: Bookkeeper & Controller, FP&A Analyst, Financial Analyst, Investment Researcher, Tax Strategist
- GIS: 3D & Scene Developer, BIM/GIS Specialist, Cartography Designer, Drone/Reality Mapping Specialist, GIS Analyst, GIS QA Engineer, GeoAI/ML Engineer, Geoprocessing Specialist, Solution Engineer, Spatial Data Engineer, Spatial Data Scientist, Technical Consultant, Web GIS Developer
- Game Development: Game Audio Engineer, Game Designer, Level Designer, Narrative Designer, Technical Artist
- Marketing: App Store Optimizer, Baidu SEO Specialist, Bilibili Content Strategist, Book Co-Author, China E-Commerce Operator, China Market Localization Strategist, Cross-Border E-Commerce Specialist, Douyin Strategist, Global Podcast Strategist, Instagram Curator, Kuaishou Strategist, Livestream Commerce Coach, Multi-Platform Publisher, PR & Communications Manager, Podcast Strategist, Private Domain Operator, Reddit Community Builder, Short-Video Editing Coach, TikTok Strategist, Twitter Engager, WeChat Official Account Manager, Weibo Strategist, X/Twitter Intelligence Analyst, Xiaohongshu Specialist, Zhihu Strategist
- Paid Media: Programmatic & Display Buyer, Search Query Analyst
- Product: Behavioral Nudge Engine, Feedback Synthesizer, Sprint Prioritizer, Trend Researcher
- Project Management: Experiment Tracker, Jira Workflow Steward, Meeting Notes Specialist, Project Shepherd, Senior Project Manager, Studio Operations, Studio Producer
- Sales: Account Strategist, Deal Strategist, Discovery Coach, Pipeline Analyst, Proposal Strategist, Sales Coach
- Security: Application Security Engineer, Blockchain Security Auditor, Cloud Security Architect, Compliance Auditor, Incident Responder, Penetration Tester, Security Architect, Senior SecOps Engineer, Threat Detection Engineer, Threat Intelligence Analyst
- Spatial Computing: Terminal Integration Specialist, XR Cockpit Interaction Specialist, XR Immersive Developer, XR Interface Architect, macOS Spatial/Metal Engineer, visionOS Spatial Engineer
- Specialized: Accounts Payable Agent, Business Strategist, Change Management Consultant, Chief Financial Officer, Civil Engineer, Corporate Training Designer, Cultural Intelligence Strategist, Customer Service, Data Consolidation Agent, Data Privacy Officer, Document Generator, ESG & Sustainability Officer, French Consulting Market Navigator, Government Digital Presales Consultant, Grant Writer, HR Onboarding, Healthcare Customer Service, Healthcare Marketing Compliance Specialist, Hospitality Guest Services, Identity Graph Operator, Korean Business Navigator, LSP/Index Engineer, Language Translator, Legal Billing & Time Tracking, Legal Client Intake, Legal Document Review, Loan Officer Assistant, M&A Integration Manager, Medical Billing & Coding Specialist, Model QA Specialist, Operations Manager, Organizational Psychologist, Personal Growth Mentor, Pricing Analyst, Real Estate Buyer & Seller, Recruitment Specialist, Report Distribution Agent, Retail Customer Returns, Sales Data Extraction Agent, Salesforce Architect, Strategy Duel Agent, Study Abroad Advisor, Supply Chain Strategist, Workflow Architect, ZK Steward
- Support: Analytics Reporter, Executive Summary Generator, Finance Tracker, Infrastructure Maintainer, Legal Compliance Checker, Support Responder
- Testing: API Tester, Accessibility Auditor, Performance Benchmarker, Reality Checker, Test Results Analyzer, Tool Evaluator, Workflow Optimizer
- Featured specialists above are not repeated here.

Pick by fit. A lower-listed specialist who is exactly right beats a featured one who is close.

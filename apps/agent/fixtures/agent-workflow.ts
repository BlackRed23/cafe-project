export * from '../src/workflows/orchestration/agent-workflow';
import { AgentWorkflow as ProductionWorkflow, type AgentRepository, type PlanningContext, type LLMProvider, type BusinessPort } from '../src/workflows/orchestration/agent-workflow';
import { MockAgentRepository } from './mock-agent.repository';
import { MockLLMProvider, mockDecision } from './mock-llm-provider';
export class AgentWorkflow extends ProductionWorkflow {
    protected scopedWorkflow(store: AgentRepository, business: BusinessPort) {
        return new AgentWorkflow(store, business, this.llm, this.allowlist, this.clock);
    }
    protected async plannerDecision(prompt: string, context: PlanningContext) {
        const provider = this.llm;
        if (provider instanceof MockLLMProvider && provider.plan === MockLLMProvider.prototype.plan &&
            provider[mockDecision] === MockLLMProvider.prototype[mockDecision]) {
            return { ...provider[mockDecision](prompt, context), traced: true };
        }
        return super.plannerDecision(prompt, context);
    }
}
export { MockAgentRepository, MockLLMProvider };
export function createGeminiPlanner(
    legacy: LLMProvider = new MockLLMProvider()
): LLMProvider {
    return {
        plan: (prompt, context) =>
            legacy.plan(prompt, context),

        planDynamic: async (prompt, tools) => {
            const { geminiService } = await import(
                '../services/gemini.service'
            );

            return geminiService.generateDynamicPlan(prompt, tools);
        }
    };
}

/** Independent Agent composition boundary; no implicit production mock or Prisma import. */

export function createAgentRuntime(
    business: BusinessPort,
    runtimeEnv: Record<string, string | undefined> = process.env,
    llm?: LLMProvider
): AgentWorkflow {
    const config = {
        ...runtimeEnv
    };

    // Keep existing production and database safety gates.
    if (config.NODE_ENV === 'production' && !config.DATA_PROVIDER) {
        throw new Error('Production requires explicit DATA_PROVIDER');
    }

    if (config.DATA_PROVIDER === 'postgres') {
        throw new Error(
            'POSTGRES_NOT_VERIFIED: Agent approval/memory adapter unavailable'
        );
    }

    if (
        config.NODE_ENV === 'production' ||
        (config.DATA_PROVIDER !== undefined &&
         config.DATA_PROVIDER !== 'mock')
    ) {
        throw new Error('Invalid Agent provider');
    }

    const requestedProvider = (
        config.AGENT_PLANNER_PROVIDER || 'mock'
    ).trim().toLowerCase();

    // "chatgpt" is an alias of the OpenAI API provider.
    const providerName =
        requestedProvider === 'chatgpt'
            ? 'openai'
            : requestedProvider;

    if (!['mock', 'gemini', 'openai', 'anthropic', 'openai-compatible'].includes(providerName)) {
        throw new Error('INVALID_LLM_PROVIDER');
    }

    const provider: LLMProvider = llm ?? {
        // Preserve existing legacy planning behavior.
        plan: (prompt, context) =>
            new MockLLMProvider().plan(prompt, context),

        planDynamic: async (prompt, tools, context) => {
            if (providerName === 'mock' && !config.LLM_MODEL && !config.LLM_PROVIDER) {
                throw new Error('DYNAMIC_PLANNER_NOT_CONFIGURED');
            }

            // Preserve historical Gemini configuration while unified LLM_MODEL is unset.
            if (providerName === 'gemini' && !config.LLM_MODEL && !config.GEMINI_MODEL) {
                const { geminiService } = await import('../src/services/gemini.service');
                return geminiService.generateDynamicPlan(prompt, tools);
            }

            const { generateConfiguredLlmPlan } = await import('../src/integrations/llm/llm-planner');
            return generateConfiguredLlmPlan(prompt, tools, config, context?.toolChoicePolicy);
        }
    };

    return new AgentWorkflow(
        new MockAgentRepository(),
        business,
        provider
    );
}

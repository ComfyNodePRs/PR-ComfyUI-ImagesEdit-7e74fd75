export const imageWorkflows = new Map();

export function registerImageWorkflow(nodeType, provider) {
    imageWorkflows.set(nodeType, provider);
}

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { prepareEdit } from "./edit-tools.js";
import { registerImageWorkflow } from "./workflow-registry.js";

const workflowUrl = new URL("./workflows/minimax_h3_image_edit.json", import.meta.url);
const referenceNodes = [63, 73, 80, 81, 82, 83, 84, 85];
const textToImagePrompt = `Expand the user's prompt into one clear, concrete description of a single finished image. Preserve the requested subjects, composition, style, colors, and any literal text in its original language. Describe only what should appear in the image.
Return only a valid JSON object with the string field "expanded_caption".
User prompt: {input text}`;

function settingsFor(node) {
    return Object.fromEntries((node.widgets ?? []).map(widget => [widget.name, widget.value]));
}

function uploadName(file, index) {
    const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
    return `images-edit-${index}.${extension}`;
}

async function uploadImage(file, index, mask) {
    const form = new FormData();
    form.append("image", file, uploadName(file, index));
    form.append("type", "temp");
    form.append("subfolder", "images-edit-minimax");
    const response = await api.fetchApi("/upload/image", { method: "POST", body: form });
    if (!response.ok) throw new Error("无法将修图素材交给本地 ComfyUI。");
    let result = await response.json();
    if (mask) {
        form.set("image", mask, "images-edit-mask.png");
        form.set("original_ref", JSON.stringify({ filename: result.name, subfolder: result.subfolder, type: result.type }));
        const masked = await api.fetchApi("/upload/mask", { method: "POST", body: form });
        if (!masked.ok) throw new Error("无法将局部蒙版交给本地 ComfyUI。");
        result = await masked.json();
    }
    return `${result.subfolder ? `${result.subfolder}/` : ""}${result.name} [temp]`;
}

function executionError(result) {
    const message = result?.status?.messages?.find(([event]) => event === "execution_error");
    return message?.[1]?.exception_message;
}

async function waitForImage(promptId, onStatus) {
    for (;;) {
        const history = await api.fetchApi(`/history/${encodeURIComponent(promptId)}`);
        if (!history.ok) throw new Error("无法查询本地图像任务。");
        const result = (await history.json())[promptId];
        if (!result) {
            onStatus?.("等待 ComfyUI 处理");
            await new Promise(resolve => setTimeout(resolve, 600));
            continue;
        }
        const error = executionError(result);
        if (error) throw new Error(error);
        const file = result.outputs?.["9"]?.images?.[0];
        if (!file) throw new Error("MiniMax H3 没有返回图片。");
        const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" });
        const response = await api.fetchApi(`/view?${query}`);
        if (!response.ok) throw new Error("无法读取 MiniMax H3 图像结果。");
        return [await response.blob()];
    }
}

async function createPrompt(node, { mode, image, prompt, edit, size, onStatus }) {
    const values = settingsFor(node);
    if (values.clip_name?.split(/[\\/]/).pop() === "qwen3.5_9b_w4a8_gptq.safetensors") {
        throw new Error("Qwen3.5 9B 请放在 PE 提示词编码器。H3 主文本编码器需要 5120 维模型，例如 Qwen3-VL 32B。");
    }
    const generating = mode === "generate";
    let uploaded = [];
    let hasMask = false;
    if (!generating) {
        if (!image) throw new Error("MiniMax H3 图像修图需要先选择原图。");
        const prepared = edit ? await prepareEdit(image, prompt, edit) : { image, prompt, references: [] };
        if (prepared.references.length > referenceNodes.length)
            throw new Error(`MiniMax H3 图像修图最多支持 ${referenceNodes.length} 张参考图。`);
        prompt = prepared.prompt;
        hasMask = Boolean(prepared.mask);
        onStatus?.("上传修图素材");
        uploaded = await Promise.all([
            uploadImage(prepared.image, 0, prepared.mask),
            ...prepared.references.map((file, index) => uploadImage(file, index + 1)),
        ]);
    }
    const response = await fetch(workflowUrl);
    if (!response.ok) throw new Error("无法读取内置 MiniMax H3 图像工作流。");
    const workflow = await response.json();
    const graph = new node.graph.constructor();
    graph.configure(workflow);
    const promptData = await app.graphToPrompt(graph);
    const output = promptData.output;

    if (generating) {
        for (const id of [45, 56, 48, 50, 62]) delete output[id];
        delete output["32"].inputs["images.image_0"];
        delete output["34"].inputs["images.image1"];
        const [width, height] = size.split("x").map(Number);
        Object.assign(output["32"].inputs, { width, height });
        output["39"].inputs.value = textToImagePrompt;
    } else {
        output["45"].inputs.image = uploaded[0];
        output["32"].inputs.width = ["50", 0];
        output["32"].inputs.height = ["50", 1];
        if (hasMask) {
            // Follow the image's resize and center crop so brush strokes stay aligned.
            output["86"] = { ...output["56"], inputs: { ...output["56"].inputs, input: ["45", 1] } };
            output["87"] = { ...output["48"], inputs: { ...output["48"].inputs, input: ["86", 0] } };
            output["88"] = {
                class_type: "VAEEncodeForInpaint",
                inputs: { pixels: ["48", 0], vae: ["31", 0], mask: ["87", 0], grow_mask_by: 0 },
            };
            output["38"].inputs.latent_image = ["88", 0];
            output["89"] = {
                class_type: "ImageCompositeMasked",
                inputs: { destination: ["48", 0], source: ["42", 0], mask: ["87", 0], x: 0, y: 0, resize_source: false },
            };
            output["9"].inputs.images = ["89", 0];
        }
    }
    output["43"].inputs.value = prompt;
    output["29"].inputs.unet_name = values.unet_name;
    output["30"].inputs.clip_name = values.clip_name;
    if (values.pe_clip_name) output["35"].inputs.clip_name = values.pe_clip_name;
    output["31"].inputs.vae_name = values.vae_name;
    const selectedLoras = [
        { name: values.lora_name, strength: values.lora_strength },
        { name: values.lora_2_name, strength: values.lora_2_strength },
    ].filter(lora => lora.name && lora.name !== "不使用 LoRA");
    const loraNodes = { first: output["69"], second: output["72"] };
    delete output["69"];
    delete output["72"];
    if (selectedLoras.length > 0) {
        output["69"] = loraNodes.first;
        output["69"].inputs.lora_name = selectedLoras[0].name;
        output["69"].inputs.strength_model = selectedLoras[0].strength;
        output["38"].inputs.model = ["69", 0];
    } else {
        output["38"].inputs.model = ["29", 0];
    }
    if (selectedLoras.length > 1) {
        output["72"] = loraNodes.second;
        output["72"].inputs.lora_name = selectedLoras[1].name;
        output["72"].inputs.strength_model = selectedLoras[1].strength;
        output["69"].inputs.model = ["29", 0];
        output["72"].inputs.model = ["69", 0];
        output["38"].inputs.model = ["72", 0];
    }
    output["38"].inputs.seed = Math.floor(Math.random() * 1_000_000_000_000_000);
    output["38"].inputs.steps = values.steps;
    output["38"].inputs.cfg = values.cfg;
    output["38"].inputs.denoise = values.denoise;
    output["61"].inputs.value = values.enable_pe;

    for (let index = 0; index < referenceNodes.length; index++) {
        const nodeId = String(referenceNodes[index]);
        const conditioningName = `images.image_${index + 1}`;
        const textName = `images.image${index + 2}`;
        if (index + 1 < uploaded.length) {
            output[nodeId].inputs.image = uploaded[index + 1];
            output["32"].inputs[conditioningName] = [nodeId, 0];
            output["34"].inputs[textName] = [nodeId, 0];
        } else {
            delete output[nodeId];
            delete output["32"].inputs[conditioningName];
            delete output["34"].inputs[textName];
        }
    }
    if (!values.enable_pe) {
        delete output["41"].inputs.on_true;
        for (const id of [34, 35, 39, 40, 44]) delete output[id];
    }
    return output;
}

registerImageWorkflow("ImagesEditMiniMaxH3Workflow", {
    label: "H3-images",
    generateSizes: [
        ["约 4 MP", [["1:1", "2048x2048"]]],
        ["约 16 MP（推荐）", [
            ["1:1", "4096x4096"],
            ["4:3", "4736x3552"],
            ["3:4", "3552x4736"],
            ["3:2", "5024x3360"],
            ["2:3", "3360x5024"],
            ["16:9", "5472x3072"],
            ["9:16", "3072x5472"],
            ["21:9", "6272x2688"],
        ]],
    ],
    modes: ["generate", "edit"],
    editTools: ["prompt", "markup", "mask"],
    referenceSlots: referenceNodes.length,
    async run(request) {
        const { node, mode, onStatus } = request;
        const output = await createPrompt(node, request);
        const action = mode === "generate" ? "生图" : "修图";
        onStatus?.(`提交 MiniMax H3 ${action}任务`);
        const result = await api.queuePrompt(0, { output, workflow: node.graph.serialize() });
        if (!result.prompt_id) throw new Error(`MiniMax H3 ${action}任务提交失败。`);
        return waitForImage(result.prompt_id, onStatus);
    },
});


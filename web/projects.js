async function projectTransaction(mode, run) {
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("ComfyUI-ImagesEdit", 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore("projects", { keyPath: "id" });
            request.result.createObjectStore("summaries", { keyPath: "id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(["projects", "summaries"], mode);
            const request = run(tx.objectStore("projects"), tx.objectStore("summaries"));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

export function listProjects() {
    return projectTransaction("readonly", (_, summaries) => summaries.getAll());
}

export function readProject(id) {
    return projectTransaction("readonly", projects => projects.get(id));
}

export function writeProject(project) {
    return projectTransaction("readwrite", (projects, summaries) => {
        const { id, name, updated, images } = project;
        projects.put(project);
        return summaries.put({ id, name, updated, count: images.length });
    });
}

export function deleteProject(id) {
    return projectTransaction("readwrite", (projects, summaries) => {
        projects.delete(id);
        return summaries.delete(id);
    });
}

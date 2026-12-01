import { formatarData } from "./formatar";

// chamadas ao backend
async function requisicao(url, opcoes = {}) {
    let res;

    try {
        res = await fetch(url, {
            headers: { "Content-Type": "application/json" },
            ...opcoes,
        });
    } catch {
        throw new Error("Não foi possível conectar ao servidor.");
    }

    const dados = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(dados.erro?.mensagem || `Erro ${res.status}`);
    }
    return dados;
}

function enviar(metodo, url, corpo) {
    return requisicao(url, { method: metodo, body: JSON.stringify(corpo) });
}

// troca os nomes curtos do backend pelos das telas
const equipamentoDaApi = (e) => ({
    idEquipamento: e.id,
    versaoFirmware: e.firmware,
    versaoSoftware: e.software,
    status: e.status,
    cadastradoPor: e.cadastradoPor,
    ultimaMedicao: e.ultimaInspecao?.medicao,
});

const inspecaoDaApi = (i) => ({ ...i, versaoFirmware: i.firmware, versaoSoftware: i.software });

const resultadoDaApi = (r) => ({
    inspecao: inspecaoDaApi(r.inspecao),
    equipamento: equipamentoDaApi(r.equipamento),
});

export async function listarEquipamentos() {
    return (await requisicao("/api/equipamentos")).map(equipamentoDaApi);
}

export function cadastrarEquipamento(e) {
    return enviar("POST", "/api/equipamentos", {
        id: e.idEquipamento,
        firmware: e.versaoFirmware,
        software: e.versaoSoftware,
        cadastradoPor: e.cadastradoPor,
    });
}

export async function buscarEquipamento(id) {
    return equipamentoDaApi(await requisicao(`/api/equipamentos/${id}`));
}

export function alterarVersoes(id, dados) {
    return enviar("PATCH", `/api/equipamentos/${id}/versoes`, {
        firmware: dados.versaoFirmware,
        software: dados.versaoSoftware,
        responsavel: dados.responsavel,
        justificativa: dados.justificativa,
    });
}

export async function listarInspecoes(id) {
    return (await requisicao(`/api/equipamentos/${id}/inspecoes`)).map(inspecaoDaApi);
}

export async function registrarInspecao(id, dados) {
    return resultadoDaApi(await enviar("POST", `/api/equipamentos/${id}/inspecoes`, dados));
}

export function listarVersoes(id) {
    return requisicao(`/api/equipamentos/${id}/historico`);
}

// as correções vêm da linha do tempo
export async function listarCorrecoes(id) {
    const eventos = await requisicao(`/api/equipamentos/${id}/linha-do-tempo`);
    return eventos.filter((e) => e.tipo === "correcao").map((e) => ({ ...e, idInspecao: e.inspecaoId }));
}

const TEXTOS = {
    cadastro: (e) => ["Cadastro", `${e.firmwareNovo} / ${e.softwareNovo}, por ${e.responsavel}`],
    inspecao: (e) => [`Inspeção #${e.id}`, `medição ${e.medicao} (${e.classificacao}), por ${e.responsavel}`],
    versao: (e) => [
        "Mudança de versão",
        `${e.firmwareAnterior} → ${e.firmwareNovo}, ${e.softwareAnterior} → ${e.softwareNovo}: ${e.justificativa}`,
    ],
    correcao: (e) => [
        `Correção da inspeção #${e.inspecaoId}`,
        `medição ${e.medicaoAnterior} → ${e.medicaoNova}, aprovada ${e.aprovadaAnterior ? "sim" : "não"} → ${e.aprovadaNova ? "sim" : "não"}: ${e.justificativa}`,
    ],
};

export async function linhaDoTempo(id) {
    const eventos = await requisicao(`/api/equipamentos/${id}/linha-do-tempo`);
    return eventos.map((e) => {
        const [evento, detalhe] = TEXTOS[e.tipo](e);
        return { evento: `${formatarData(e.dataHora)} · ${evento}`, detalhe };
    });
}

export async function corrigirInspecao(idInspecao, dados) {
    return resultadoDaApi(await enviar("PATCH", `/api/inspecoes/${idInspecao}`, dados));
}

// aprovar é um PATCH só com a aprovação
export async function aprovarInspecao(idInspecao, dados) {
    return resultadoDaApi(await enviar("PATCH", `/api/inspecoes/${idInspecao}`, { ...dados, aprovada: true }));
}

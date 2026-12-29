import axios from 'axios';
import https from 'node:https';
import { gzipSync, gunzipSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import type { DPSData, PedidoCancelamentoData } from '../xml-service';
import xmlService from '../xml-service';
import signatureService from '../signature-service';
import type { NfseProvider, EmitResult } from './types';

export const SEFIN_HOMOLOGACAO = 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional';
export const SEFIN_PRODUCAO = 'https://sefin.nfse.gov.br/SefinNacional';

/** O Sefin rejeita (E1229) XML sem declaração de codificação UTF-8; ela fica fora do elemento assinado. */
export const xmlParaEnvio = (xml: string) => Buffer.from(
    xml.startsWith('<?xml') ? xml : `<?xml version="1.0" encoding="UTF-8"?>${xml}`, 'utf8');

export interface CancelResult {
    eventoXml: string;
    idEvento: string;
    processadoEm: string | null;
}

/** O Sefin recusou porque a nota já tem evento de cancelamento (ex.: repetição após timeout ou cancelada no portal). */
export class NfseJaCanceladaError extends Error {
    constructor(public readonly detalhe: string) {
        super(`A NFS-e já está cancelada no Emissor Nacional: ${detalhe}`);
    }
}

type ErroSefin = { Codigo?: string; codigo?: string; Descricao?: string; descricao?: string; xMotivo?: string; Complemento?: string };

export function rejeicaoCorrigivelConfirmada(resposta: unknown, dpsId: string): boolean {
    if (!resposta || typeof resposta !== 'object') return false;
    const r = resposta as Record<string, unknown>;
    return r.tipoAmbiente === 2 && r.idDPS === dpsId
        && Array.isArray(r.erros) && r.erros.length > 0
        && r.erros.every((erro: unknown) => erro !== null && typeof erro === 'object'
            && 'Codigo' in erro && (erro.Codigo === 'E0008' || erro.Codigo === 'E0239' || erro.Codigo === 'E1235'));
}

export class DpsRejeitadaError extends Error {
    constructor(public readonly resposta: unknown) {
        super(`DPS rejeitada, sem autorização da nota: ${JSON.stringify(resposta)}. Corrija os dados antes de reenviar a mesma DPS.`);
    }
}

function errosDaResposta(dados: unknown): ErroSefin[] {
    if (!dados || typeof dados !== 'object') return [];
    const d = dados as { erros?: unknown; erro?: unknown };
    const lista = [d.erros, d.erro].flatMap(e => Array.isArray(e) ? e : e && typeof e === 'object' ? [e] : []);
    return lista as ErroSefin[];
}

function isErroVersaoSchema102(resposta: unknown, expectedId?: string): boolean {
    if (!resposta || typeof resposta !== 'object') return false;
    const r = resposta as Record<string, unknown>;
    if (expectedId && 'idDPS' in r && typeof r.idDPS === 'string' && r.idDPS !== expectedId) {
        return false;
    }
    const erros = errosDaResposta(resposta);
    if (erros.length === 0) return false;
    const todosE1235 = erros.every((e) => (e.Codigo || e.codigo) === 'E1235');
    if (!todosE1235) return false;
    return erros.some((e) => /TVerNFSe|'versao' attribute|invalid child element 'serv'|'indDest'/i.test(
        `${e.Descricao || e.descricao || ''} ${e.Complemento || ''}`
    ));
}

export class NationalProvider implements NfseProvider {
    private async sendDpsAttempt(
        attemptData: DPSData,
        ambiente: 1 | 2,
        base: string,
        privateKey: string,
        certificate: string,
        httpsAgent: https.Agent,
    ): Promise<{ result: EmitResult & { invoiceId: string; message: string }; id: string }> {
        const xml = xmlService.generateDPS(attemptData);
        const id = xml.match(/Id="(DPS\d{42})"/)?.[1];
        if (!id) throw new Error('Identificador nacional da DPS inválido.');
        const signedXml = signatureService.signXML(xml, privateKey, certificate, id);
        const response = await axios.post<{
            chaveAcesso?: string; nfseXmlGZipB64?: string;
            erros?: { Codigo?: string; Descricao?: string; Complemento?: string }[];
        }>(`${base}/nfse`, {
            dpsXmlGZipB64: gzipSync(xmlParaEnvio(signedXml)).toString('base64'),
        }, { httpsAgent, timeout: 30_000, maxRedirects: 0, maxContentLength: 4_000_000 });
        if (response.data.erros?.length) throw new Error(JSON.stringify(response.data.erros));
        const encoded = response.data.nfseXmlGZipB64;
        const chave = response.data.chaveAcesso;
        if (!encoded || !/^[A-Za-z0-9]{50}$/.test(chave || '')) {
            throw new Error('Resposta sem XML autorizado ou chave nacional. Não tente novamente sem consultar a DPS no portal.');
        }
        const officialXml = gunzipSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 2_000_000 }).toString('utf8');
        const doc = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }).parse(officialXml);
        const nfse = doc.NFSe?.infNFSe;
        if (!/^\d{1,13}$/.test(nfse?.nNFSe || '') || nfse['@_Id'] !== `NFS${chave}`
            || nfse.DPS?.infDPS?.['@_Id'] !== id || nfse.DPS?.infDPS?.tpAmb !== String(ambiente)
            || nfse.DPS?.infDPS?.prest?.CNPJ !== attemptData.prestador.cnpj) {
            throw new Error('XML de retorno não corresponde à DPS/emitente de homologação. Confira no portal antes de repetir.');
        }
        return {
            id,
            result: {
                success: true, status: 'authorized', invoiceId: nfse.nNFSe,
                message: ambiente === 1 ? 'NFS-e de produção autorizada pelo Emissor Nacional.' : 'NFS-e de homologação autorizada pelo Emissor Nacional — sem validade fiscal.',
                xml: officialXml,
                accessLink: `https://${ambiente === 1 ? 'www.nfse.gov.br' : 'www.producaorestrita.nfse.gov.br'}/ConsultaPublica/?tpc=1&chave=${chave}`,
            },
        };
    }

    public async emit(data: DPSData, pfxBase64: string, passphrase: string): Promise<EmitResult & { invoiceId: string; message: string }> {
        const ambiente = data.ambiente ?? 2;
        if (ambiente !== 1 && ambiente !== 2) throw new Error('Ambiente nacional inválido.');
        const base = ambiente === 1 ? SEFIN_PRODUCAO : SEFIN_HOMOLOGACAO;
        const versaoInicial: '1.01' | '1.02' = data.versao ?? (ambiente === 2 ? '1.02' : '1.01');
        const xmlInicial = xmlService.generateDPS({ ...data, versao: versaoInicial });
        const idInicial = xmlInicial.match(/Id="(DPS\d{42})"/)?.[1];
        if (!idInicial) throw new Error('Identificador nacional da DPS inválido.');
        const { privateKey, certificate } = signatureService.extractFromPfx(pfxBase64, passphrase);
        const httpsAgent = new https.Agent({ cert: certificate, key: privateKey, rejectUnauthorized: true });
        try {
            try {
                return (await this.sendDpsAttempt({ ...data, versao: versaoInicial }, ambiente, base, privateKey, certificate, httpsAgent)).result;
            } catch (firstErr) {
                const respostaPrimeira = axios.isAxiosError(firstErr) ? firstErr.response?.data : undefined;
                const statusPrimeiro = axios.isAxiosError(firstErr) ? firstErr.response?.status : undefined;
                if (versaoInicial !== '1.02' && statusPrimeiro === 400 && isErroVersaoSchema102(respostaPrimeira, idInicial)) {
                    console.warn(`[NFS-e nacional] Ambiente ${ambiente} exigiu leiaute v1.02 (E1235); reenviando DPS ${idInicial} em versao="1.02".`);
                    return (await this.sendDpsAttempt({ ...data, versao: '1.02' }, ambiente, base, privateKey, certificate, httpsAgent)).result;
                }
                throw firstErr;
            }
        } catch (err) {
            if (axios.isAxiosError(err)) {
                const resposta = err.response?.data;
                if (err.response?.status === 400 && rejeicaoCorrigivelConfirmada(resposta, idInicial)) {
                    throw new DpsRejeitadaError(resposta);
                }
                throw new Error(`Homologação nacional: ${resposta ? JSON.stringify(resposta) : err.message}. Consulte a DPS ${idInicial} antes de reenviar.`);
            }
            throw err;
        } finally {
            httpsAgent.destroy();
        }
    }

    private async sendCancelarAttempt(
        pedido: PedidoCancelamentoData,
        base: string,
        privateKey: string,
        certificate: string,
        httpsAgent: https.Agent,
    ): Promise<CancelResult> {
        const xml = xmlService.generatePedidoCancelamento(pedido);
        const id = `PRE${pedido.chaveAcesso}101101`;
        const signedXml = signatureService.signXML(xml, privateKey, certificate, id);
        const response = await axios.post<{ eventoXmlGZipB64?: string }>(`${base}/nfse/${pedido.chaveAcesso}/eventos`, {
            pedidoRegistroEventoXmlGZipB64: gzipSync(xmlParaEnvio(signedXml)).toString('base64'),
        }, { httpsAgent, timeout: 30_000, maxRedirects: 0, maxContentLength: 4_000_000 });
        const erros = errosDaResposta(response.data);
        if (erros.some(e => (e.Codigo || e.codigo) === 'E0840')) throw new NfseJaCanceladaError(JSON.stringify(erros));
        if (erros.length) throw new Error(`Cancelamento nacional recusado: ${JSON.stringify(erros)}`);
        const encoded = response.data?.eventoXmlGZipB64;
        if (!encoded) throw new Error('Resposta sem o XML do evento de cancelamento. Confira a situação da nota no portal antes de repetir.');
        const eventoXml = gunzipSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 2_000_000 }).toString('utf8');
        const doc = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }).parse(eventoXml);
        const inf = doc.evento?.infEvento;
        const ped = inf?.pedRegEvento?.infPedReg;
        const idEvento = String(inf?.['@_Id'] || '');
        if (!idEvento.startsWith(`EVT${pedido.chaveAcesso}101101`) || ped?.chNFSe !== pedido.chaveAcesso || !ped?.e101101) {
            throw new Error('O evento retornado não corresponde ao cancelamento desta NFS-e. Confira no portal antes de repetir.');
        }
        return { eventoXml, idEvento, processadoEm: typeof inf.dhProc === 'string' ? inf.dhProc : null };
    }

    public async cancelar(pedido: PedidoCancelamentoData, pfxBase64: string, passphrase: string): Promise<CancelResult> {
        const versaoInicial: '1.01' | '1.02' = pedido.versao ?? (pedido.ambiente === 2 ? '1.02' : '1.01');
        const { privateKey, certificate } = signatureService.extractFromPfx(pfxBase64, passphrase);
        const base = pedido.ambiente === 1 ? SEFIN_PRODUCAO : SEFIN_HOMOLOGACAO;
        const httpsAgent = new https.Agent({ cert: certificate, key: privateKey, rejectUnauthorized: true });
        try {
            try {
                return await this.sendCancelarAttempt({ ...pedido, versao: versaoInicial }, base, privateKey, certificate, httpsAgent);
            } catch (firstErr) {
                if (axios.isAxiosError(firstErr)) {
                    const respostaPrimeira = firstErr.response?.data;
                    const statusPrimeiro = firstErr.response?.status;
                    if (versaoInicial !== '1.02' && statusPrimeiro === 400 && isErroVersaoSchema102(respostaPrimeira)) {
                        console.warn(`[NFS-e nacional] Ambiente ${pedido.ambiente} exigiu pedRegEvento v1.02 (E1235); reenviando cancelamento em versao="1.02".`);
                        try {
                            return await this.sendCancelarAttempt({ ...pedido, versao: '1.02' }, base, privateKey, certificate, httpsAgent);
                        } catch (retryErr) {
                            if (!axios.isAxiosError(retryErr)) throw retryErr;
                            const erros = errosDaResposta(retryErr.response?.data);
                            if (erros.some(e => (e.Codigo || e.codigo) === 'E0840')) throw new NfseJaCanceladaError(JSON.stringify(erros));
                            const detalhe = retryErr.response?.data ? JSON.stringify(retryErr.response.data) : retryErr.message;
                            throw new Error(`Cancelamento nacional recusado ou sem resposta: ${detalhe}. Confira a situação da nota no portal antes de repetir.`);
                        }
                    }
                    const erros = errosDaResposta(respostaPrimeira);
                    if (erros.some(e => (e.Codigo || e.codigo) === 'E0840')) throw new NfseJaCanceladaError(JSON.stringify(erros));
                    const detalhe = respostaPrimeira ? JSON.stringify(respostaPrimeira) : firstErr.message;
                    throw new Error(`Cancelamento nacional recusado ou sem resposta: ${detalhe}. Confira a situação da nota no portal antes de repetir.`);
                }
                throw firstErr;
            }
        } finally {
            httpsAgent.destroy();
        }
    }
}

const nationalProvider = new NationalProvider();
export default nationalProvider;

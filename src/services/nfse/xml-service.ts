import { XMLBuilder } from 'fast-xml-parser';
import { validarPedidoCancelamento, type MotivoCancelamento } from './cancelamento';

export interface DPSData {
    ambiente?: 1 | 2;
    versao?: '1.01' | '1.02';
    numero: string;
    serie: string;
    dataEmissao: string;
    prestador: {
        cnpj: string;
        inscricaoMunicipal: string;
    };
    tomador: {
        cnpj?: string;
        cpf?: string;
        razaoSocial: string;
        email?: string;
        endereco?: {
            codigoMunicipio: string;
            cep: string;
            logradouro: string;
            numero: string;
            complemento?: string;
            bairro: string;
        };
    };
    servico: {
        codigoItemListaServico: string;
        valorServicos: number;
        discriminacao: string;
    };
    nacional?: {
        municipioEmissao: string;
        municipioPrestacao: string;
        competencia: string;
        codigoTributacaoNacional: string;
        codigoTributacaoMunicipal?: string;
        codigoNbs?: string;
        percentualTributosSimples: number;
        regimeConfirmado: 'simples-me-epp';
    };
}

export class XmlService {
    private builder: XMLBuilder;

    constructor() {
        this.builder = new XMLBuilder({
            format: true,
            ignoreAttributes: false,
            suppressEmptyNode: true,
        });
    }

    public generateDPS(data: DPSData): string {
        const nacional = data.nacional;
        if (!nacional || nacional.regimeConfirmado !== 'simples-me-epp') {
            throw new Error('Confirme o regime ME/EPP do Simples e os parâmetros nacionais antes de gerar a DPS de homologação.');
        }
        const validar = (valor: string, regex: RegExp, campo: string) => {
            if (!regex.test(valor)) throw new Error(`${campo} inválido.`);
        };
        validar(data.numero, /^[1-9]\d{0,14}$/, 'Número da DPS');
        validar(data.serie, /^(?:\d{1,4}|[0-8]\d{4})$/, 'Série da DPS (0 a 89999)');
        validar(data.prestador.cnpj, /^\d{14}$/, 'CNPJ do prestador');
        validar(nacional.municipioEmissao, /^\d{7}$/, 'Município de emissão (IBGE)');
        validar(nacional.municipioPrestacao, /^\d{7}$/, 'Município de prestação (IBGE)');
        validar(nacional.codigoTributacaoNacional, /^\d{6}$/, 'Código de tributação nacional');
        validar(nacional.competencia, /^\d{4}-\d{2}-\d{2}$/, 'Competência');
        if (!Number.isFinite(Date.parse(`${nacional.competencia}T00:00:00Z`))
            || new Date(`${nacional.competencia}T00:00:00Z`).toISOString().slice(0, 10) !== nacional.competencia) {
            throw new Error('Competência inválida.');
        }
        if (!Number.isFinite(Date.parse(data.dataEmissao)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:00$/.test(data.dataEmissao)) {
            throw new Error('Data de emissão deve conter segundos e fuso horário numérico, sem milissegundos.');
        }
        const anoEmissao = Number(data.dataEmissao.slice(0, 4));
        const anoCompetencia = Number(nacional.competencia.slice(0, 4));
        if (![2026, 2027].includes(anoEmissao) || ![2026, 2027].includes(anoCompetencia)) {
            throw new Error('Este fluxo cobre o Simples em 2026 e 2027 (transição NT 009). Parametrize IBS/CBS antes de emitir para 2028.');
        }
        if (!Number.isFinite(data.servico.valorServicos) || data.servico.valorServicos <= 0
            || !data.servico.discriminacao.trim() || data.servico.discriminacao.length > 2000) {
            throw new Error('Informe valor positivo e descrição do serviço de até 2000 caracteres.');
        }
        if (!Number.isFinite(nacional.percentualTributosSimples)
            || nacional.percentualTributosSimples < 0 || nacional.percentualTributosSimples > 100) {
            throw new Error('Informe o percentual aproximado de tributos do Simples, confirmado com o contador.');
        }
        if (nacional.codigoTributacaoMunicipal) validar(nacional.codigoTributacaoMunicipal, /^\d{3}$/, 'Código de tributação municipal');
        validar(nacional.codigoNbs || '', /^\d{9}$/, 'Código NBS (obrigatório com IBS/CBS, regra E0322)');
        if (Boolean(data.tomador.cnpj) === Boolean(data.tomador.cpf)) throw new Error('Informe apenas CNPJ ou CPF do tomador.');
        if (data.tomador.cnpj) validar(data.tomador.cnpj, /^\d{14}$/, 'CNPJ do tomador');
        if (data.tomador.cpf) validar(data.tomador.cpf, /^\d{11}$/, 'CPF do tomador');
        if (!data.tomador.razaoSocial.trim()) throw new Error('Nome do tomador obrigatório.');
        const endereco = data.tomador.endereco;
        if (!endereco) throw new Error('Endereço nacional do tomador obrigatório para IBS/CBS.');
        validar(endereco.codigoMunicipio, /^\d{7}$/, 'Município do tomador (IBGE)');
        validar(endereco.cep, /^\d{8}$/, 'CEP do tomador');
        for (const [nome, valor, limite] of [
            ['Logradouro', endereco.logradouro, 255], ['Número', endereco.numero, 60],
            ['Bairro', endereco.bairro, 60],
        ] as const) {
            if (!valor.trim() || valor.length > limite) throw new Error(`${nome} do tomador inválido.`);
        }
        if (endereco.complemento && endereco.complemento.length > 156) throw new Error('Complemento do tomador inválido.');
        // NT009 release 1: já em homologação; produção a partir de 01/12/2026.
        const leiauteNt009 = (data.ambiente ?? 2) === 2
            || Date.parse(data.dataEmissao) >= Date.parse('2026-12-01T00:00:00-03:00');
        const classificacao = { CST: '000', cClassTrib: '000001' };
        const versao = data.versao ?? ((data.ambiente ?? 2) === 2 ? '1.02' : '1.01');
        const isV102 = versao === '1.02';
        const id = `DPS${nacional.municipioEmissao}2${data.prestador.cnpj}${data.serie.padStart(5, '0')}${data.numero.padStart(15, '0')}`;
        const dpsObject = {
            DPS: {
                "@_xmlns": "http://www.sped.fazenda.gov.br/nfse",
                "@_versao": versao,
                infDPS: {
                    "@_Id": id,
                    tpAmb: data.ambiente ?? 2,
                    dhEmi: data.dataEmissao,
                    verAplic: "791holding_1.0",
                    serie: data.serie,
                    nDPS: data.numero,
                    dCompet: nacional.competencia,
                    tpEmit: 1,
                    finNFSe: leiauteNt009 ? 0 : undefined,
                    cLocEmi: nacional.municipioEmissao,
                    prest: {
                        CNPJ: data.prestador.cnpj,
                        regTrib: { opSimpNac: 3, regApTribSN: 1, regEspTrib: 0 },
                    },
                    toma: {
                        CNPJ: data.tomador.cnpj ? data.tomador.cnpj.replace(/\D/g, '') : undefined,
                        CPF: data.tomador.cpf ? data.tomador.cpf.replace(/\D/g, '') : undefined,
                        xNome: data.tomador.razaoSocial,
                        end: {
                            endNac: { cMun: endereco.codigoMunicipio, CEP: endereco.cep },
                            xLgr: endereco.logradouro,
                            nro: endereco.numero,
                            xCpl: endereco.complemento || undefined,
                            xBairro: endereco.bairro,
                        },
                        email: data.tomador.email || undefined,
                    },
                    indDest: isV102 ? 0 : undefined,
                    serv: {
                        locPrest: { cLocPrestacao: nacional.municipioPrestacao },
                        cServ: {
                            cTribNac: nacional.codigoTributacaoNacional,
                            cTribMun: nacional.codigoTributacaoMunicipal || undefined,
                            ...(leiauteNt009
                                ? { cNBS: nacional.codigoNbs, xDescServ: data.servico.discriminacao }
                                : { xDescServ: data.servico.discriminacao, cNBS: nacional.codigoNbs }),
                        },
                    },
                    valores: {
                        vServPrest: { vServ: data.servico.valorServicos.toFixed(2) },
                        trib: {
                            tribMun: { tribISSQN: 1, tpRetISSQN: 1 },
                            totTrib: { pTotTribSN: nacional.percentualTributosSimples.toFixed(2) },
                        },
                    },
                    // Obrigatório para competência a partir de 01/10/2026 (E0855). 100301: demais serviços
                    // onerosos, local do domicílio do adquirente (Anexo C IndOp). CST 000/000001: tributação integral.
                    IBSCBS: {
                        finNFSe: leiauteNt009 ? undefined : 0,
                        indFinal: data.tomador.cpf ? 1 : 0,
                        cIndOp: '100301',
                        indDest: isV102 ? undefined : 0,
                        valores: { trib: leiauteNt009 ? classificacao : { gIBSCBS: classificacao } },
                    },
                }
            }
        };

        return this.builder.build(dpsObject);
    }

    /** Pedido de registro do evento e101101 (leiaute pedRegEvento 1.01 / 1.02). */
    public generatePedidoCancelamento(data: PedidoCancelamentoData): string {
        if (!/^[A-Za-z0-9]{50}$/.test(data.chaveAcesso)) throw new Error('Chave de acesso nacional inválida (50 caracteres).');
        if (!/^\d{14}$/.test(data.cnpjAutor)) throw new Error('CNPJ do autor do cancelamento inválido.');
        if (data.ambiente !== 1 && data.ambiente !== 2) throw new Error('Ambiente nacional inválido.');
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:00$/.test(data.dataEvento) || !Number.isFinite(Date.parse(data.dataEvento))) {
            throw new Error('Data do evento deve conter segundos e fuso horário numérico, sem milissegundos.');
        }
        const erro = validarPedidoCancelamento(data.motivo, data.justificativa);
        if (erro) throw new Error(erro);
        return this.builder.build({
            pedRegEvento: {
                "@_xmlns": "http://www.sped.fazenda.gov.br/nfse",
                "@_versao": data.versao ?? (data.ambiente === 2 ? "1.02" : "1.01"),
                infPedReg: {
                    "@_Id": `PRE${data.chaveAcesso}101101`,
                    tpAmb: data.ambiente,
                    verAplic: "791holding_1.0",
                    dhEvento: data.dataEvento,
                    CNPJAutor: data.cnpjAutor,
                    chNFSe: data.chaveAcesso,
                    e101101: {
                        xDesc: 'Cancelamento de NFS-e',
                        cMotivo: data.motivo,
                        xMotivo: data.justificativa.trim(),
                    },
                },
            },
        });
    }
}

export interface PedidoCancelamentoData {
    chaveAcesso: string;
    cnpjAutor: string;
    ambiente: 1 | 2;
    versao?: '1.01' | '1.02';
    dataEvento: string;
    motivo: MotivoCancelamento;
    justificativa: string;
}

const xmlService = new XmlService();
export default xmlService;

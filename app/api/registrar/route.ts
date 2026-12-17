import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';

// Endpoint para lancamentos vindos de fora (Muse): POST /api/registrar
// Auth: Authorization: Bearer <DESCOMPLICA_API_KEY> (chave propria do Descomplica, so em variavel de ambiente).
// despesa -> tabela expenses (Financeiro > Despesas); receita -> monthly_payments como receita extra (igual a importacao do C6).
// Idempotencia: cada lancamento tem um "id" unico guardado em lancamentos_api; repetir a chamada nao duplica.
// Serie mensal: "meses" de 1 a 120 repete o mesmo valor todo mes a partir de "data".
// "simular": true mostra o que seria criado, sem gravar nada.
// DELETE /api/registrar com o id apaga o lancamento (ou a serie) e o controle de duplicados.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MONTHS_FULL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const PESSOAS = ['Felipe', 'Nicolle', 'Descomplica'];
const TIPOS_DESPESA = ['despesa', 'expense', 'saida'];
const TIPOS_RECEITA = ['receita', 'income', 'entrada'];

function sha(s: string) {
  return createHash('sha256').update(s).digest();
}

function autorizado(req: NextRequest) {
  const key = process.env.DESCOMPLICA_API_KEY || '';
  if (key.length < 32) return false; // sem chave configurada (ou curta demais) o endpoint fica fechado
  const h = req.headers.get('authorization') || '';
  const got = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  return timingSafeEqual(sha(got), sha(key));
}

function norm(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function dataValida(dia: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
  const [y, m, d] = dia.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Soma meses mantendo o dia; em meses mais curtos usa o ultimo dia do mes.
function somarMeses(dia: string, i: number): string {
  const [y, m, d] = dia.split('-').map(Number);
  const total = y * 12 + (m - 1) + i;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad(nm)}-${pad(Math.min(d, ultimo))}`;
}

function brl(v: number) {
  return v.toFixed(2);
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'nao autorizado' }, { status: 401 });
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'json invalido' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'json invalido' }, { status: 400 });

    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const valor = Math.round(Number(body.valor) * 100) / 100;
    const descricao = String(body.descricao || '').trim().slice(0, 120);
    if (!Number.isFinite(valor) || valor <= 0 || valor > 1000000) return NextResponse.json({ error: 'valor invalido' }, { status: 400 });
    if (!descricao) return NextResponse.json({ error: 'descricao obrigatoria' }, { status: 400 });

    const t = norm(String(body.tipo || 'despesa'));
    const receita = TIPOS_RECEITA.includes(t);
    if (!receita && !TIPOS_DESPESA.includes(t)) return NextResponse.json({ error: 'tipo invalido: use despesa ou receita' }, { status: 400 });
    const tipo = receita ? 'receita' : 'despesa';

    let quem = 'Felipe';
    if (body.quem !== undefined && body.quem !== null && String(body.quem).trim() !== '') {
      const achou = PESSOAS.find((p) => norm(p) === norm(String(body.quem)));
      if (!achou) return NextResponse.json({ error: 'quem invalido: use ' + PESSOAS.join(', ') }, { status: 400 });
      quem = achou;
    }

    // Categoria: so vale para despesa. Vem da tabela expense_categories (as mesmas da tela Financeiro).
    let categoria: string | null = null;
    let categoriaAssumida = false;
    if (!receita) {
      const { data: cats, error: catErr } = await supabase.from('expense_categories').select('name');
      if (catErr || !cats) return NextResponse.json({ error: 'erro ao ler categorias' }, { status: 500 });
      const nomes = cats.map((c: { name: string }) => c.name);
      const pedido = norm(String(body.categoria || ''));
      const achou = nomes.find((n: string) => norm(n) === pedido)
        || (pedido === 'salario' ? nomes.find((n: string) => norm(n) === 'salario professor') : undefined)
        || (pedido === 'material' ? nomes.find((n: string) => norm(n) === 'material didatico') : undefined);
      if (achou) {
        categoria = achou;
      } else {
        categoria = nomes.find((n: string) => norm(n) === 'outros') || 'Outros';
        categoriaAssumida = true;
      }
    }

    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const dia = body.data === undefined || body.data === null || String(body.data).trim() === '' ? hoje : String(body.data).trim();
    if (!dataValida(dia)) return NextResponse.json({ error: 'data invalida: use AAAA-MM-DD' }, { status: 400 });

    const meses = body.meses === undefined || body.meses === null ? 1 : Math.floor(Number(body.meses));
    if (!Number.isFinite(meses) || meses < 1 || meses > 120) return NextResponse.json({ error: 'meses invalido: use de 1 a 120' }, { status: 400 });
    const simular = body.simular === true;
    const numerar = body.numerar !== false;
    const idBase = body.id !== undefined && body.id !== null && String(body.id).trim() !== '' ? String(body.id).trim().slice(0, 80) : null;
    if (meses > 1 && !idBase) return NextResponse.json({ error: 'id obrigatorio quando meses > 1' }, { status: 400 });

    const rotulo = receita ? 'Receita' : 'Despesa';
    const linhas: { chave: string; dia: string; descricao: string }[] = [];
    for (let i = 0; i < meses; i++) {
      linhas.push({
        chave: meses === 1 ? (idBase ? 'api:' + idBase : 'api:auto:' + randomUUID()) : `api:${idBase}:${i + 1}`,
        dia: meses === 1 ? dia : somarMeses(dia, i),
        descricao: meses > 1 && numerar ? `${descricao} (${i + 1}/${meses})`.slice(0, 160) : descricao,
      });
    }
    const primeira = linhas[0].dia;
    const ultima = linhas[linhas.length - 1].dia;
    const total = Math.round(valor * meses * 100) / 100;
    const catTxt = categoria ? ` (${categoria}${categoriaAssumida ? ', assumida' : ''})` : '';
    const resumo = meses === 1
      ? `${rotulo} R$ ${brl(valor)} · ${descricao}${catTxt} · ${dia} · ${quem}`
      : `${rotulo} fixa R$ ${brl(valor)} x ${meses} · ${descricao}${catTxt} · de ${primeira} ate ${ultima} · total R$ ${brl(total)} · ${quem}`;

    // Quais ja existem (so chaves reais; id automatico nunca repete).
    const chavesIdem = idBase ? linhas.map((l) => l.chave) : [];
    let jaExistem = new Set<string>();
    if (chavesIdem.length > 0) {
      const { data: ex, error: exErr } = await supabase.from('lancamentos_api').select('id').in('id', chavesIdem);
      if (exErr) throw exErr;
      jaExistem = new Set((ex || []).map((e: { id: string }) => e.id));
    }

    if (simular) {
      return NextResponse.json({
        ok: true,
        simulacao: true,
        tipo,
        categoria,
        categoria_assumida: categoriaAssumida,
        quem,
        criaria: linhas.length - jaExistem.size,
        ja_existiriam: jaExistem.size,
        primeira,
        ultima,
        valor_cada: valor,
        total,
        exemplo: linhas.slice(0, 3).map((l) => ({ data: l.dia, descricao: l.descricao })),
        resumo,
      });
    }

    const novas = linhas.filter((l) => !jaExistem.has(l.chave));
    if (novas.length === 0) {
      const { data: prim } = await supabase.from('lancamentos_api').select('registro_id').eq('id', linhas[0].chave).maybeSingle();
      return NextResponse.json({ ok: true, id: prim?.registro_id ?? null, duplicado: true, criados: 0, ja_existiam: linhas.length, resumo });
    }

    // 1) Reserva as chaves (protege contra chamadas repetidas ao mesmo tempo). Volta so o que foi realmente reservado.
    const tabela = receita ? 'monthly_payments' : 'expenses';
    const reservas = novas.map((l) => ({ id: l.chave, tabela, registro_id: randomUUID(), tipo, quem }));
    const { data: reservadas, error: resErr } = await supabase
      .from('lancamentos_api')
      .upsert(reservas, { onConflict: 'id', ignoreDuplicates: true })
      .select('id, registro_id');
    if (resErr) throw resErr;
    const mapaReg = new Map<string, string>((reservadas || []).map((r: { id: string; registro_id: string }): [string, string] => [r.id, r.registro_id]));
    const aGravar = novas.filter((l) => mapaReg.has(l.chave));

    // 2) Grava os lancamentos. Data de hoje ou passada = pago; futura = pendente.
    const criadoEm = new Date().toISOString();
    const registros = aGravar.map((l) => {
      const [y, m] = l.dia.split('-').map(Number);
      const pago = l.dia <= hoje;
      const base = {
        id: mapaReg.get(l.chave)!,
        month: MONTHS_FULL[m - 1],
        year: y,
        due_date: l.dia,
        paid_date: pago ? l.dia : null,
        status: pago ? 'paid' : 'pending',
        created_at: criadoEm,
      };
      if (receita) {
        return { ...base, student_name: l.descricao, amount: valor, final_amount: valor, discount: 0, is_extra: true };
      }
      return { ...base, category_name: categoria, description: l.descricao, amount: valor, is_recurring: meses > 1 };
    });
    if (registros.length > 0) {
      const { error: insErr } = await supabase.from(tabela).insert(registros);
      if (insErr) {
        // desfaz as reservas para a chamada poder ser repetida
        await supabase.from('lancamentos_api').delete().in('id', aGravar.map((l) => l.chave));
        throw insErr;
      }
    }

    const primeiroId = mapaReg.get(linhas[0].chave) ?? null;
    return NextResponse.json({
      ok: true,
      id: primeiroId,
      tipo,
      categoria,
      quem,
      criados: registros.length,
      ja_existiam: linhas.length - registros.length,
      duplicado: registros.length === 0,
      primeira,
      ultima,
      total,
      resumo,
    });
  } catch (e) {
    console.error('api/registrar', e);
    return NextResponse.json({ error: 'erro ao registrar' }, { status: 500 });
  }
}

// DELETE /api/registrar  { "id": "...", "simular": true? }  (ou ?id=...)
// Apaga o lancamento criado por esse id (e toda a serie mensal, se for o caso) e o controle de duplicados,
// para o mesmo id poder ser lancado de novo. So mexe em registros que o proprio /api/registrar criou.
export async function DELETE(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'nao autorizado' }, { status: 401 });
  try {
    let body: any = {};
    try {
      const txt = await req.text();
      if (txt.trim()) body = JSON.parse(txt);
    } catch {
      return NextResponse.json({ error: 'json invalido' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') body = {};
    const url = new URL(req.url);
    const bruto = body.id ?? url.searchParams.get('id');
    const id = bruto !== undefined && bruto !== null ? String(bruto).trim().slice(0, 80) : '';
    if (!id) return NextResponse.json({ error: 'id obrigatorio' }, { status: 400 });
    const simular = body.simular === true || url.searchParams.get('simular') === 'true';

    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Chaves possiveis: lancamento unico (api:<id>) ou serie mensal (api:<id>:1 ... api:<id>:120).
    const chaves = ['api:' + id];
    for (let i = 1; i <= 120; i++) chaves.push(`api:${id}:${i}`);
    const { data: ctl, error: ctlErr } = await supabase.from('lancamentos_api').select('id, tabela, registro_id, tipo').in('id', chaves);
    if (ctlErr) throw ctlErr;
    if (!ctl || ctl.length === 0) return NextResponse.json({ ok: false, error: 'id nao encontrado' }, { status: 404 });

    const TABELAS = ['expenses', 'monthly_payments'];
    const idsPorTabela = new Map<string, string[]>();
    for (const c of ctl as { tabela: string; registro_id: string }[]) {
      if (!TABELAS.includes(c.tabela) || !c.registro_id) continue;
      idsPorTabela.set(c.tabela, [...(idsPorTabela.get(c.tabela) || []), c.registro_id]);
    }

    // Le o que existe hoje (para mostrar o que sera/foi apagado).
    const itens: { data: string; descricao: string; valor: number }[] = [];
    for (const [tabela, ids] of idsPorTabela) {
      const colDesc = tabela === 'expenses' ? 'description' : 'student_name';
      let q = supabase.from(tabela).select(`id, ${colDesc}, amount, due_date`).in('id', ids);
      if (tabela === 'monthly_payments') q = q.eq('is_extra', true);
      const { data: linhas, error: lerErr } = await q;
      if (lerErr) throw lerErr;
      for (const r of (linhas || []) as any[]) itens.push({ data: r.due_date, descricao: r[colDesc], valor: Number(r.amount) });
    }
    itens.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    const total = Math.round(itens.reduce((s, i) => s + i.valor, 0) * 100) / 100;
    const tipo = ctl[0].tipo;
    const resumo = itens.length === 0
      ? `Nada para apagar em ${id} (so o controle de duplicados)`
      : itens.length === 1
        ? `${tipo === 'receita' ? 'Receita' : 'Despesa'} R$ ${brl(itens[0].valor)} · ${itens[0].descricao} · ${itens[0].data}`
        : `${itens.length} lancamentos · ${itens[0].descricao} · de ${itens[0].data} ate ${itens[itens.length - 1].data} · total R$ ${brl(total)}`;
    const exemplo = itens.slice(0, 3);

    if (simular) {
      return NextResponse.json({ ok: true, simulacao: true, id, apagaria: itens.length, controles: ctl.length, total, exemplo, resumo });
    }

    // 1) apaga os lancamentos; 2) so depois o controle (se algo falhar no meio, repetir a chamada termina o servico).
    let apagados = 0;
    for (const [tabela, ids] of idsPorTabela) {
      let d = supabase.from(tabela).delete().in('id', ids);
      if (tabela === 'monthly_payments') d = d.eq('is_extra', true);
      const { data: feitos, error: delErr } = await d.select('id');
      if (delErr) throw delErr;
      apagados += (feitos || []).length;
    }
    const { error: ctlDelErr } = await supabase.from('lancamentos_api').delete().in('id', (ctl as { id: string }[]).map((c) => c.id));
    if (ctlDelErr) throw ctlDelErr;

    return NextResponse.json({ ok: true, id, apagados, controles: ctl.length, total, exemplo, resumo, pode_lancar_de_novo: true });
  } catch (e) {
    console.error('api/registrar DELETE', e);
    return NextResponse.json({ error: 'erro ao apagar' }, { status: 500 });
  }
}

'use client';

import React, { useState, useEffect } from 'react';
import { BookOpen, CheckCircle, XCircle, RefreshCw, Calendar, Search, User, Clock, X, DollarSign, Check } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';

export default function AbsencesView() {
  const [schedules, setSchedules] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterTeacher, setFilterTeacher] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterDate, setFilterDate] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showRemarcarModal, setShowRemarcarModal] = useState<any>(null);
  const [remarcarData, setRemarcarData] = useState({ date: '', start_time: '08:00', end_time: '09:00', notes: '' });
  const [savingRemarcar, setSavingRemarcar] = useState(false);
  const [feriados, setFeriados] = useState<any[]>([]);
  const [showPayPanel, setShowPayPanel] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [savingPay, setSavingPay] = useState(false);
  const [payDone, setPayDone] = useState(false);
  const [lastPayIds, setLastPayIds] = useState<{ paymentId: string; expenseId: string | null } | null>(null);
  const [undoingPay, setUndoingPay] = useState(false);

  useEffect(() => {
    fetchData();
    const channel = supabase
      .channel('schedules_changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedules' }, () => {
        fetchData();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const fetchData = async () => {
    setLoading(true);
    const [schedulesRes, teachersRes, feriadosRes] = await Promise.all([
      supabase.from('schedules').select('*').order('date', { ascending: false }),
      supabase.from('teachers').select('id, name, weekly_lessons, monthly_value, payment_method, pix_key, recebe_feriado').order('name'),
      supabase.from('feriados').select('data, recorrente, titulo'),
    ]);
    setSchedules(schedulesRes.data || []);
    setTeachers(teachersRes.data || []);
    setFeriados(feriadosRes.data || []);
    setLoading(false);
  };

  const confirmLesson = async (id: string) => {
    await supabase.from('schedules').update({ status: 'concluido', admin_confirmed: true }).eq('id', id);
    // Se esta aula era uma reposição de outra (ou de varias), fecha o ciclo de todas as originais
    const lesson = schedules.find(s => s.id === id);
    const idsOriginais: string[] = (lesson as any)?.reposicao_de_ids || ((lesson as any)?.reposicao_de_id ? [(lesson as any).reposicao_de_id] : []);
    for (const origId of idsOriginais) {
      await supabase.from('schedules').update({ status: 'reposicao_concluida' }).eq('id', origId);
    }
    fetchData();
    toast.success('Aula confirmada!');
  };

  const rejectLesson = async (id: string) => {
    // Recusar a confirmacao NAO cancela a aula (ela pode nem ter acontecido ainda, so foi marcada errada) -
    // reverte pro estado normal, pronta pra ser marcada de novo, do jeito certo, quando o dia chegar.
    await supabase.from('schedules').update({ status: 'confirmado', attendance_status: null, admin_confirmed: false }).eq('id', id);
    fetchData();
    toast.error('Aula recusada e revertida para pendente!');
  };

  const markNotified = async (id: string, current: boolean) => {
    await supabase.from('schedules').update({ attendance_status: current ? null : 'justificada' }).eq('id', id);
    fetchData();
    toast.success(current ? 'Marcado como falta' : 'Justificado!');
  };

  const markReposicao = async (id: string) => {
    // Marca como reposição pendente e abre modal para agendar nova data
    await supabase.from('schedules').update({ 
      reposicao_pendente: true,
      status: 'reposicao_marcada'
    }).eq('id', id);
    fetchData();
    toast.success('Reposição marcada! Agende a nova data.');
    const s = schedules.find(x => x.id === id);
    if (s) setShowRemarcarModal(s);
  };

  const remarcarAula = async () => {
    if (!showRemarcarModal || !remarcarData.date) { toast.error('Informe a nova data!'); return; }
    setSavingRemarcar(true);
    try {
      await supabase.from('schedules').insert({
        date: remarcarData.date,
        start_time: remarcarData.start_time,
        end_time: remarcarData.end_time,
        subject: showRemarcarModal.subject,
        student_name: showRemarcarModal.student_name,
        student_id: showRemarcarModal.student_id,
        teacher_id: (remarcarData as any).teacher_id || showRemarcarModal.teacher_id,
        teacher_name: teachers.find(t => t.id === ((remarcarData as any).teacher_id || showRemarcarModal.teacher_id))?.name || showRemarcarModal.teacher_name,
        notes: remarcarData.notes || 'Reposicao da aula de ' + showRemarcarModal.date,
        status: 'confirmado',
        reposicao_pendente: false,
        reposicao_de_ids: [showRemarcarModal.id],
        created_at: new Date().toISOString(),
      });
      await supabase.from('schedules').update({
        reposicao_pendente: false,
        notes: (showRemarcarModal.notes || '') + ' | Remarcado para ' + remarcarData.date,
      }).eq('id', showRemarcarModal.id);

      // Notificação para o professor
      const teacherId = (remarcarData as any).teacher_id || showRemarcarModal.teacher_id;
      if (teacherId) {
        await supabase.from('notifications').insert({
          user_id: teacherId,
          title: '📅 Reposição agendada: ' + (showRemarcarModal.subject || 'Aula'),
          message: 'Uma aula de reposição foi agendada para ' + new Date(remarcarData.date + 'T00:00:00').toLocaleDateString('pt-BR') + ' das ' + remarcarData.start_time + ' às ' + remarcarData.end_time + '.',
          type: 'info',
        });
      }
      toast.success('Aula remarcada!');

      // Abre WhatsApp para o responsável
      const { data: studentData } = await supabase
        .from('students')
        .select('parent_name, parent_phone')
        .ilike('name', showRemarcarModal.student_name)
        .limit(1)
        .single();

      if (studentData?.parent_phone) {
        const tel = studentData.parent_phone.replace(/\D/g, '');
        const dataFormatada = new Date(remarcarData.date + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
        const msgTexto = encodeURIComponent(
          'Olá, ' + (studentData.parent_name || 'Responsável') + '! 👋\n\n' +
          '📅 Informamos que a aula de *' + showRemarcarModal.subject + '* do(a) *' + showRemarcarModal.student_name + '* foi remarcada.\n\n' +
          '🗓️ *Nova data:* ' + dataFormatada + '\n' +
          '🕐 *Horário:* ' + remarcarData.start_time + ' às ' + remarcarData.end_time + '\n\n' +
          'Qualquer dúvida estamos à disposição! 🙏\n\n' +
          '_Professora Descomplica_'
        );
        (() => { const _a = document.createElement('a'); _a.href = 'https://wa.me/55' + tel + '?text=' + msgTexto; _a.target = '_blank'; _a.rel = 'noopener noreferrer'; document.body.appendChild(_a); _a.click(); document.body.removeChild(_a); })();
      }

      setShowRemarcarModal(null);
      setRemarcarData({ date: '', start_time: '08:00', end_time: '09:00', notes: '' });
      fetchData();
    } catch (e: any) { toast.error('Erro: ' + e.message); }
    finally { setSavingRemarcar(false); }
  };

  const filtered = schedules.filter(s => {
    const matchSearch = !searchTerm ||
      s.student_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.teacher_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.subject?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchTeacher = !filterTeacher || s.teacher_id === filterTeacher;
    const matchDate = !filterDate || s.date === filterDate;
    const matchDateRange = (!filterDateFrom && !filterDateTo) ||
      (filterDateFrom && filterDateTo ? s.date >= filterDateFrom && s.date <= filterDateTo :
        filterDateFrom ? s.date >= filterDateFrom : s.date <= filterDateTo);
    const matchStatus = filterStatus === 'all' ? true :
      filterStatus === 'concluido' ? (s.status === 'concluido' || s.status === 'reposicao_concluida') :
      filterStatus === 'confirmado' ? (s.status === 'confirmado' || s.status === 'agendado') :
      filterStatus === 'aguardando' ? s.status === 'aguardando_confirmacao' :
      filterStatus === 'falta' ? s.attendance_status === 'falta' || s.attendance_status === 'Ausente' :
      filterStatus === 'justificada' ? (s.attendance_status === 'justificada' || s.attendance_status === 'Justificada') && !s.reposicao_pendente && s.status !== 'reposicao_marcada' && s.status !== 'reposicao_concluida' && s.status !== 'concluido' :
      filterStatus === 'reposicao' ? (s.reposicao_pendente === true || s.status === 'reposicao_marcada') :
      filterStatus === 'avulsa' ? s.lesson_type === 'avulsa' :
      s.status !== 'reposicao_concluida';
    return matchSearch && matchTeacher && matchDate && matchDateRange && matchStatus;
  });

  const baseKpi = schedules.filter(s => {
    const matchTeacher = !filterTeacher || s.teacher_id === filterTeacher;
    const matchDateRange = (!filterDateFrom && !filterDateTo) ||
      (filterDateFrom && filterDateTo ? s.date >= filterDateFrom && s.date <= filterDateTo :
        filterDateFrom ? s.date >= filterDateFrom : s.date <= filterDateTo);
    const matchDate = !filterDate || s.date === filterDate;
    return matchTeacher && matchDate && matchDateRange && s.status !== 'reposicao_concluida';
  });
  const base = baseKpi;
  const total = base.length;
  const concluidas = base.filter(s => (s.status === 'concluido' && s.admin_confirmed) || s.status === 'reposicao_concluida').length;
  const reposicoesConcluidas = base.filter(s => s.status === 'reposicao_concluida').length;
  const aguardando = base.filter(s => s.status === 'aguardando_confirmacao').length;
  const faltas = base.filter(s => s.attendance_status === 'falta' || s.attendance_status === 'Ausente').length;
  const justificadas = base.filter(s => (s.attendance_status === 'justificada' || s.attendance_status === 'Justificada') && !s.reposicao_pendente && s.status !== 'reposicao_marcada' && s.status !== 'reposicao_concluida' && s.status !== 'concluido').length;
  const reposicoes = base.filter(s => s.reposicao_pendente || s.status === 'reposicao_marcada').length;
  const avulsas = base.filter(s => s.lesson_type === 'avulsa').length;

  // Base especifica pra pagamento: mesmo filtro de professora+periodo da tela,
  // mas SEM excluir reposicao_concluida (aula original justificada tambem conta pra pagamento).
  const selectedTeacher = teachers.find((t: any) => t.id === filterTeacher);
  const hojeStr = new Date().toISOString().split('T')[0];
  const pagamentoBase = schedules.filter((s: any) => {
    const matchTeacher = !filterTeacher || s.teacher_id === filterTeacher;
    const matchDateRange = (!filterDateFrom && !filterDateTo) ||
      (filterDateFrom && filterDateTo ? s.date >= filterDateFrom && s.date <= filterDateTo :
        filterDateFrom ? s.date >= filterDateFrom : s.date <= filterDateTo);
    return matchTeacher && matchDateRange;
  });
  const isFeriado = (dateStr: string) => {
    const [, m, d] = dateStr.split('-');
    return feriados.some((f: any) => {
      if (!f.data) return false;
      const [, fm, fd] = f.data.split('-');
      return f.recorrente ? (fm === m && fd === d) : f.data === dateStr;
    });
  };
  // Professora que por contrato NAO recebe feriado (teachers.recebe_feriado = false): a aula em feriado sai da conta.
  const semFeriado = (s: any) => (teachers.find((t: any) => t.id === s.teacher_id) as any)?.recebe_feriado === false;
  // Aula marcada (presenca/justificada/feriado ja gravado) conta. Falta so conta se a professora
  // NAO foi liberada (ficou trabalhando). Aula em feriado cadastrado sem marcacao tambem conta
  // automaticamente (grade fixa), e vira 'feriado' gravado ao confirmar o pagamento.
  // Reposicao cuja aula ORIGINAL ja foi paga (original marcada sem professora liberada, ou anterior ao
  // recesso 27/07) nao conta de novo. Original do RECESSO (27/07 a 31/07) nunca foi paga -> a reposicao conta.
  // Original que nao existe mais tambem continua contando.
  const schedPorId = new Map<string, any>(schedules.map((x: any) => [x.id, x] as [string, any]));
  // Vaga substituida: a aula foi dada pela professora a OUTRO aluno. O vinculo entre as duas linhas fica nas observacoes:
  // na do aluno que faltou "| Substituido por X" e na do substituto "Substituindo Y (motivo)".
  const vagaSubstituidaPor = (s: any): string | null => {
    const m = /Substituido por\s+([^|]+)/.exec(s?.notes || '');
    return m ? m[1].trim() : null;
  };
  const substituindoQuem = (s: any): string | null => {
    const m = /Substituindo\s+([^|(]+)/.exec(s?.notes || '');
    const nome = m ? m[1].trim() : '';
    return nome || null;
  };
  // Troca de professora na aula ("Substituido: Alciléa ... por Verônica ..."): mostra de quem a professora atual esta cobrindo.
  const professoraSubstituida = (s: any): string | null => {
    const m = /Substituido:\s*([^|\n]+?)\s+por\s+([^|\n]+)/.exec(s?.notes || '');
    if (!m) return null;
    const original = m[1].trim();
    const atual = m[2].trim();
    if (!original || atual.toLowerCase() !== (s?.teacher_name || '').trim().toLowerCase()) return null;
    return original.split(/\s+/)[0];
  };
  const reposicaoJaPaga = (s: any) => {
    const ids: string[] = (s.reposicao_de_ids && s.reposicao_de_ids.length > 0) ? s.reposicao_de_ids : (s.reposicao_de_id ? [s.reposicao_de_id] : []);
    return ids.some((oid: string) => {
      const o = schedPorId.get(oid);
      if (!o) return false;
      if (o.desconto_folha_em) return false; // original ja descontada da professora que nao vai repor: a reposicao conta pra quem der
      if (o.date && o.date >= '2026-07-27' && o.date <= '2026-07-31') return false; // original do recesso: nao foi paga
      if (o.date && o.date < '2026-07-27') return true;
      return !!o.attendance_status && !o.professor_liberado;
    });
  };
  const pagaveisMarcadas = pagamentoBase.filter((s: any) => {
    if (!s.attendance_status) return false;
    const st = (s.attendance_status || '').toLowerCase();
    if (s.professor_liberado && !(Number(s.horas_pagas) > 0)) return false; // liberada, vaga substituida, ou reposicao ja paga antes do sistema -> nunca conta (exceto horas parciais em horas_pagas, ex.: 30min de espera)
    if (reposicaoJaPaga(s)) return false; // reposicao de aula original ja paga -> nao conta de novo
    if (st === 'feriado' && semFeriado(s) && isFeriado(s.date)) return false; // contrato nao paga feriado (15/10 Dia dos Professores nao esta na tabela de feriados -> conta)
    return true;
  });
  const pagRepoJaPagas = pagamentoBase.filter((s: any) => !!s.attendance_status && !s.professor_liberado && reposicaoJaPaga(s)).length;
  const pagLiberadas = pagamentoBase.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'falta' && s.professor_liberado && !(Number(s.horas_pagas) > 0) && !vagaSubstituidaPor(s)).length;
  const pagVagasSubstituidas = pagamentoBase.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'falta' && s.professor_liberado && !!vagaSubstituidaPor(s)).length;
  const pagaveisFeriadoNovo = pagamentoBase.filter((s: any) => !s.attendance_status && isFeriado(s.date) && !semFeriado(s));
  const pagaveis =[...pagaveisMarcadas, ...pagaveisFeriadoNovo];
  const pagPresentes = pagaveisMarcadas.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'presente').length;
  const pagJustificadas = pagaveisMarcadas.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'justificada').length;
  const pagFaltas = pagaveisMarcadas.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'falta').length;
  const pagFeriados = pagaveisMarcadas.filter((s: any) => (s.attendance_status || '').toLowerCase() === 'feriado').length + pagaveisFeriadoNovo.length;
  const pagSemMarcacaoLista = pagamentoBase.filter((s: any) => !s.attendance_status && s.date < hojeStr && !isFeriado(s.date));
  const pagSemMarcacao = pagSemMarcacaoLista.length;
  // Nem toda aula dura 1h - calcula pelo tempo real (1h30 conta 1.5x, por exemplo).
  const getDuracaoHoras = (s: any) => {
    if (s.professor_liberado && Number(s.horas_pagas) > 0) return Number(s.horas_pagas); // aula liberada com horas parciais pagas (ex.: 0.5 = 30min de espera)
    if (!s.start_time || !s.end_time) return 1;
    const [h1, m1] = s.start_time.split(':').map(Number);
    const [h2, m2] = s.end_time.split(':').map(Number);
    const min = (h2 * 60 + m2) - (h1 * 60 + m1);
    return min > 0 ? min / 60 : 1;
  };
  const totalHoras = pagaveis.reduce((acc: number, s: any) => acc + getDuracaoHoras(s), 0);
  const gradeMensal = (selectedTeacher?.weekly_lessons || 0) * 4;
  const valorMensal = Number(selectedTeacher?.monthly_value) || 0;
  const valorPorAula = gradeMensal > 0 ? valorMensal / gradeMensal : 0; // valor de 1 aula padrao (1h) = valor por hora
  const valorCalculado = totalHoras * valorPorAula;
  const fmtMoeda = (v: number) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  // Descontos: aulas ja pagas em periodos anteriores que a professora nao vai repor.
  // A aula guarda em desconto_folha_em a data (dentro do periodo da folha) em que o desconto entra.
  const descontosLista = !filterTeacher ? [] : schedules
    .filter((s: any) => s.teacher_id === filterTeacher && !!s.desconto_folha_em &&
      (!filterDateFrom || s.desconto_folha_em >= filterDateFrom) && (!filterDateTo || s.desconto_folha_em <= filterDateTo))
    .sort((a: any, b: any) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
  const descontoHoras = descontosLista.reduce((acc: number, s: any) => acc + getDuracaoHoras(s), 0);
  const descontoValor = descontoHoras * valorPorAula;
  const valorAPagar = valorCalculado - descontoValor;

  const getStatusLabel = (s: any) => {
    if (s.status === 'falta_confirmada') return { label: '', color: '' };
    if (s.attendance_status === 'feriado' || (s.date && isFeriado(s.date))) return { label: '', color: '' };
    if (s.status === 'concluido' && s.admin_confirmed) return { label: 'Concluida', color: 'bg-green-100 text-green-700' };
    if (s.status === 'aguardando_confirmacao') return { label: 'Aguard. Confirmacao', color: 'bg-orange-100 text-orange-700' };
    if (s.status === 'reposicao_marcada') return { label: 'Reposicao Marcada', color: 'bg-blue-100 text-blue-700' };
    if (s.status === 'reposicao_concluida') return { label: 'Reposicao Concluida', color: 'bg-green-100 text-green-600' };
    if (s.status === 'concluido') return { label: 'Concluida', color: 'bg-green-100 text-green-700' };
    if (s.status === 'cancelado') return { label: 'Cancelada', color: 'bg-red-100 text-red-700' };
    return { label: 'Agendada', color: 'bg-blue-100 text-blue-700' };
  };

  const getAttendanceLabel = (s: any) => {
    if (s.attendance_status === 'Presente' || s.attendance_status === 'presente') return { label: 'Presente', color: 'text-green-600' };
    if (s.status === 'falta_confirmada') return { label: 'Falta Confirmada', color: 'bg-red-100 text-red-700' };
    if (s.attendance_status === 'falta' || s.attendance_status === 'Ausente') return { label: 'Falta', color: 'text-red-600' };
    if (s.attendance_status === 'justificada' || s.attendance_status === 'Justificada') return { label: 'Justificada', color: 'text-yellow-600' };
    if (s.attendance_status === 'feriado' || (s.date && isFeriado(s.date))) return { label: 'Feriado', color: 'text-purple-600' };
    return null;
  };

  const abrirPagamento = () => {
    setPayAmount(valorAPagar.toFixed(2));
    setPayNotes(descontosLista.length > 0
      ? 'Desconto de ' + descontosLista.length + ' reposição(ões) pendente(s) não realizada(s): ' + descontosLista.map((s: any) => (s.student_name || '').trim().split(/\s+/)[0] + ' ' + s.date.split('-').reverse().slice(0, 2).join('/')).join(', ')
      : '');
    setPayDone(false);
    setLastPayIds(null);
    setShowPayPanel(true);
  };

  const registrarPagamentoAulas = async () => {
    if (!selectedTeacher || !payAmount) return;
    setSavingPay(true);
    if (pagaveisFeriadoNovo.length > 0) {
      await supabase.from('schedules').update({ attendance_status: 'feriado' }).in('id', pagaveisFeriadoNovo.map((s: any) => s.id));
    }
    const amount = parseFloat(payAmount);
    const { data: paymentData, error } = await supabase.from('teacher_payments').insert({
      teacher_id: selectedTeacher.id,
      teacher_name: selectedTeacher.name,
      amount,
      period_start: filterDateFrom || null,
      period_end: filterDateTo || null,
      aulas_no_periodo: pagaveis.length,
      valor_por_aula: valorPorAula || null,
      payment_method: selectedTeacher.payment_method,
      pix_key: selectedTeacher.pix_key,
      notes: payNotes,
      status: 'pago',
      paid_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    }).select('id').single();
    if (!error) {
      const { data: cat } = await supabase.from('expense_categories').select('id').eq('name', 'Salário Professor').maybeSingle();
      const monthNames = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
      const dRef = new Date((filterDateTo || hojeStr) + 'T00:00:00');
      const { data: expenseData } = await supabase.from('expenses').insert({
        description: 'Pagamento ' + selectedTeacher.name + (filterDateFrom && filterDateTo ? ' (' + filterDateFrom.split('-').reverse().join('/') + ' a ' + filterDateTo.split('-').reverse().join('/') + ')' : ''),
        amount,
        category_id: cat?.id || null,
        category_name: 'Salário Professor',
        month: monthNames[dRef.getMonth()],
        year: dRef.getFullYear(),
        due_date: filterDateTo || hojeStr,
        status: 'paid',
        teacher_id: selectedTeacher.id,
        teacher_name: selectedTeacher.name,
      }).select('id').single();
      setLastPayIds({ paymentId: paymentData?.id, expenseId: expenseData?.id || null });
      setPayDone(true);
    } else {
      toast.error('Erro ao registrar pagamento: ' + error.message);
    }
    setSavingPay(false);
  };

  const desfazerPagamentoAulas = async () => {
    if (!lastPayIds) return;
    setUndoingPay(true);
    await supabase.from('teacher_payments').delete().eq('id', lastPayIds.paymentId);
    if (lastPayIds.expenseId) await supabase.from('expenses').delete().eq('id', lastPayIds.expenseId);
    setUndoingPay(false);
    setPayDone(false);
    setLastPayIds(null);
  };

  const exportarPDF = () => {
    const teacherName = filterTeacher ? teachers.find((t: any) => t.id === filterTeacher)?.name || '' : 'Todas';
    const fmtDate = (d: string) => { if(!d) return '---'; const [y,m,dd]=d.split('-'); return dd+'/'+m+'/'+y; };
    const periodo = fmtDate(filterDateFrom) + ' a ' + fmtDate(filterDateTo);
    const base2 = baseKpi.filter((s: any) => s.conta_pagamento !== false);
    const duracao = (start: string, end: string) => {
      const [sh,sm] = (start||'00:00').split(':').map(Number);
      const [eh,em] = (end||'00:00').split(':').map(Number);
      return ((eh*60+em)-(sh*60+sm));
    };
    const aulas1h = base2.filter((s: any) => duracao(s.start_time,s.end_time)===60).length;
    const aulas1h30 = base2.filter((s: any) => duracao(s.start_time,s.end_time)===90).length;
    const aulas2h = base2.filter((s: any) => duracao(s.start_time,s.end_time)===120).length;
    const totalHoras = pagaveis.reduce((acc: number, s: any) => acc + getDuracaoHoras(s), 0);
    const totalHorasStr = Math.floor(totalHoras) + 'h' + ((totalHoras % 1) * 60 > 0 ? String(Math.round((totalHoras % 1) * 60)).padStart(2, '0') : '00');
    const escHtml = (t: string) => (t||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const rows = base2.sort((a: any,b: any) => (a.date+a.start_time).localeCompare(b.date+b.start_time)).map((s: any) => {
      const mins = duracao(s.start_time,s.end_time);
      const durLabel = mins===60?'1h':mins===90?'1h30':mins===120?'2h':mins+'min';
      const st = (s.attendance_status==='feriado'||(s.date&&isFeriado(s.date)))?'Feriado':s.status==='reposicao_concluida'?'Concluida':(s.status==='concluido'&&s.admin_confirmed)?'Concluida':s.attendance_status==='falta'?'Falta':(s.reposicao_pendente||s.status==='reposicao_marcada')?'Reposicao':(s.attendance_status==='justificada'||s.attendance_status==='Justificada')?'Justificada':s.lesson_type==='avulsa'?'Avulsa':'Aguardando';
      const stColor = st==='Feriado'?'#EDE9FE;color:#5B21B6':st==='Concluida'?'#D1FAE5;color:#065F46':st==='Falta'?'#FEE2E2;color:#991B1B':st==='Justificada'?'#FEF3C7;color:#92400E':st==='Reposicao'?'#DBEAFE;color:#1E40AF':'#F3F4F6;color:#374151';
      const [y,m,d] = (s.date||'').split('-');
      const obsParts = [];
      if (s.motivo_falta) obsParts.push(escHtml(s.motivo_falta));
      const vagaPor = vagaSubstituidaPor(s);
      if (vagaPor) obsParts.push('<b>Vaga substituída por ' + escHtml(vagaPor) + '</b>');
      else if (s.status === 'falta_confirmada' && s.professor_liberado) obsParts.push(Number(s.horas_pagas) > 0 ? '<b>Professora liberada — conta ' + Math.round(Number(s.horas_pagas) * 60) + 'min</b>' : '<b>Professora liberada</b>');
      const substQuem = substituindoQuem(s);
      if (substQuem) obsParts.push('<b>Substituindo ' + escHtml(substQuem) + '</b>');
      const profSubst = professoraSubstituida(s);
      if (profSubst) obsParts.push('<b>Substituindo a professora ' + escHtml(profSubst) + '</b>');
      if (s.desconto_folha_em) obsParts.push('<b>Descontada na folha de ' + fmtDate(s.desconto_folha_em) + '</b>');
      const origIds = (s.reposicao_de_ids && s.reposicao_de_ids.length > 0) ? s.reposicao_de_ids : (s.reposicao_de_id ? [s.reposicao_de_id] : []);
      const origs = origIds.map((oid: string) => schedules.find((x: any) => x.id === oid)).filter(Boolean);
      origs.forEach((o: any) => {
        const [oy,om,od] = (o.date||'').split('-');
        const jaPago = o.desconto_folha_em ? ' (original descontada da professora - conta)' : (o.date && o.date >= '2026-07-27' && o.date <= '2026-07-31') ? ' (original do recesso - conta)' : (o.date && o.date < '2026-07-27' ? ' (ja paga anteriormente)' : ((o.attendance_status && !o.professor_liberado) ? ' (ja paga na aula original - nao conta)' : ''));
        obsParts.push('Reposição da aula de '+(od||'')+'/'+(om||'')+' com '+escHtml(o.teacher_name||'')+jaPago);
      });
      const obs = obsParts.join(' — ');
      return '<tr><td>'+(d||'')+'/'+( m||'')+'</td><td>'+(s.start_time||'')+'-'+(s.end_time||'')+'</td><td>'+(s.student_name||'')+'</td><td>'+durLabel+'</td><td><span style="display:inline-block;font-size:10px;font-weight:600;padding:2px 8px;border-radius:4px;background:'+stColor+'">'+st+'</span></td><td style="font-size:10px;color:#6B7280">'+obs+'</td></tr>';
    }).join('');
    // Bloco de descontos no fim do PDF (so aparece quando a professora tem aula descontada neste periodo)
    const descontoRows = descontosLista.map((s: any) => {
      const [dy, dm, dd] = (s.date || '').split('-');
      const mins = duracao(s.start_time, s.end_time);
      const durLabel = mins === 60 ? '1h' : mins === 90 ? '1h30' : mins === 120 ? '2h' : mins + 'min';
      return '<tr><td>' + dd + '/' + dm + '/' + dy + '</td><td>' + (s.start_time || '') + '-' + (s.end_time || '') + '</td><td>' + escHtml(s.student_name || '') + '</td><td>' + durLabel + '</td><td style="color:#991B1B;font-weight:600">-' + fmtMoeda(getDuracaoHoras(s) * valorPorAula) + '</td></tr>';
    }).join('');
    const descontoHtml = descontosLista.length === 0 ? '' :
      '<div class="sec" style="padding-bottom:0"><div class="sec-t">Descontos — aulas já pagas, reposição não realizada</div><table><thead><tr><th>Data da aula</th><th>Horário</th><th>Aluno</th><th>Duração</th><th>Desconto</th></tr></thead><tbody>' + descontoRows + '</tbody></table></div>' +
      '<div class="tot" style="margin-top:10px"><div class="lb">Valor das aulas (' + totalHorasStr + ')</div><div class="v" style="font-size:15px">' + fmtMoeda(valorCalculado) + '</div></div>' +
      '<div class="tot" style="border-top:0"><div class="lb">Descontos (' + descontosLista.length + ' aula' + (descontosLista.length > 1 ? 's' : '') + ')</div><div class="v" style="font-size:15px;color:#991B1B">-' + fmtMoeda(descontoValor) + '</div></div>' +
      '<div class="tot" style="border-top:0"><div class="lb">Valor a pagar</div><div class="v">' + fmtMoeda(valorAPagar) + '</div></div>';
    const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:Calibri,Arial,sans-serif;color:#1F2937}.hdr{background:#7C3AED;padding:20px 24px;color:#fff}.logo{font-size:18px;font-weight:700}.sub{font-size:13px;opacity:.8;margin-top:2px}.info{display:flex;justify-content:space-between;padding:12px 24px;background:#F8F7FF;border-bottom:1px solid #EDE9FE;font-size:12px}.info div{text-align:center}.info .l{color:#6B7280;margin-bottom:2px}.info .v{font-weight:600}.sec{padding:14px 24px}.sec-t{font-size:12px;font-weight:600;color:#7C3AED;text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid #EDE9FE}.mg{display:flex;gap:8px;margin-bottom:4px}.mc{flex:1;background:#F9FAFB;border-radius:6px;padding:10px;text-align:center}.mc .v{font-size:20px;font-weight:600;color:#7C3AED}.mc .lb{font-size:10px;color:#6B7280;margin-top:2px}.mc .s{font-size:10px;color:#9CA3AF}.sg{display:flex;gap:6px;flex-wrap:wrap}.sc{display:flex;align-items:center;gap:6px;padding:6px 10px;background:#F9FAFB;border-radius:6px;min-width:100px}.sc .d{width:6px;height:6px;border-radius:50%}.sc .v{font-size:16px;font-weight:600}.sc .lb{font-size:10px;color:#6B7280}table{width:100%;border-collapse:collapse;font-size:11px}th{text-align:left;padding:6px 8px;background:#F9FAFB;color:#6B7280;font-weight:600;border-bottom:1px solid #E5E7EB}td{padding:6px 8px;border-bottom:.5px solid #F3F4F6}.tot{padding:12px 24px;background:#F8F7FF;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #EDE9FE}.tot .lb{font-size:13px;color:#6B7280}.tot .v{font-size:20px;font-weight:600;color:#7C3AED}.ft{padding:10px 24px;background:#F9FAFB;border-top:.5px solid #E5E7EB;display:flex;justify-content:space-between;font-size:10px;color:#9CA3AF}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><div class="hdr"><div class="logo">Descomplica</div><div class="sub">Relat\u00f3rio de aulas \u2014 '+teacherName+'</div></div><div class="info"><div><div class="l">Per\u00edodo</div><div class="v">'+periodo+'</div></div><div><div class="l">Professora</div><div class="v">'+teacherName+'</div></div><div><div class="l">Gerado em</div><div class="v">'+new Date().toLocaleDateString('pt-BR')+'</div></div></div><div class="sec"><div class="sec-t">Aulas por dura\u00e7\u00e3o</div><div class="mg"><div class="mc"><div class="v">'+aulas1h+'</div><div class="lb">Aulas de 1 hora</div><div class="s">'+aulas1h+'h</div></div><div class="mc"><div class="v">'+aulas1h30+'</div><div class="lb">Aulas de 1h30</div><div class="s">'+aulas1h30+'h30</div></div><div class="mc"><div class="v">'+aulas2h+'</div><div class="lb">Aulas de 2 horas</div><div class="s">'+(aulas2h*2)+'h</div></div></div></div><div class="sec"><div class="sec-t">Status</div><div class="sg"><div class="sc"><div class="d" style="background:#16A34A"></div><div><div class="v">'+concluidas+'</div><div class="lb">Conclu\u00eddas</div></div></div><div class="sc"><div class="d" style="background:#DC2626"></div><div><div class="v">'+faltas+'</div><div class="lb">Faltas</div></div></div><div class="sc"><div class="d" style="background:#F59E0B"></div><div><div class="v">'+justificadas+'</div><div class="lb">Justificadas</div></div></div><div class="sc"><div class="d" style="background:#2563EB"></div><div><div class="v">'+reposicoes+'</div><div class="lb">Reposi\u00e7\u00f5es</div></div></div><div class="sc"><div class="d" style="background:#F97316"></div><div><div class="v">'+avulsas+'</div><div class="lb">Avulsas</div></div></div></div></div><div class="sec" style="padding-bottom:0"><div class="sec-t">Detalhamento</div><table><thead><tr><th>Data</th><th>Hor\u00e1rio</th><th>Aluno</th><th>Dura\u00e7\u00e3o</th><th>Status</th><th>Observação</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="tot"><div class="lb">Total de horas-aula</div><div class="v">'+totalHorasStr+'</div></div>'+descontoHtml+'<div class="ft"><span>Descomplica \u2014 Gest\u00e3o Escolar</span><span>'+new Date().toLocaleDateString('pt-BR')+'</span></div></body></html>';
    const w = window.open('','_blank');
    if(w){w.document.write(html);w.document.close();w.onload=()=>w.print();}
  };

  return (
    <div className="space-y-6 pb-12">
      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {[
          { label: 'Total', value: total, color: 'text-purple-600', bg: 'bg-purple-50', filter: 'all' },
          { label: 'Concluidas', value: concluidas, color: 'text-green-600', bg: 'bg-green-50', filter: 'concluido' },
          { label: 'Aguardando', value: aguardando, color: 'text-orange-600', bg: 'bg-orange-50', filter: 'aguardando' },
          { label: 'Faltas', value: faltas, color: 'text-red-600', bg: 'bg-red-50', filter: 'falta' },
          { label: 'Justificadas', value: justificadas, color: 'text-yellow-600', bg: 'bg-yellow-50', filter: 'justificada' },
          { label: 'Reposicao', value: reposicoes, color: 'text-blue-600', bg: 'bg-blue-50', filter: 'reposicao' },
          { label: 'Avulsas', value: avulsas, color: 'text-amber-600', bg: 'bg-amber-50', filter: 'avulsa' },
        ].map(kpi => (
          <button key={kpi.label} onClick={() => setFilterStatus(kpi.filter)}
            className={`bg-white rounded-2xl border shadow-sm p-4 text-left transition-all hover:shadow-md ${filterStatus === kpi.filter ? 'border-purple-300 ring-2 ring-purple-100' : 'border-gray-100'}`}>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{kpi.label}</p>
            <p className={`text-2xl font-black mt-1 ${kpi.color}`}>{kpi.value}</p>
          </button>
        ))}
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input type="text" placeholder="Buscar..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
          </div>
          <div className="relative">
            <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <select value={filterTeacher} onChange={e => setFilterTeacher(e.target.value)}
              className="w-full pl-8 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-300 appearance-none">
              <option value="">Todos professores</option>
              {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div className="relative">
            <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} placeholder="De"
              className="w-full pl-8 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
          </div>
          <div className="relative">
            <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} placeholder="Ate"
              className="w-full pl-8 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
          </div>
          <button onClick={() => { setFilterTeacher(''); setFilterDate(''); setFilterDateFrom(''); setFilterDateTo(''); setFilterStatus('all'); setSearchTerm(''); }}
            className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-xl text-sm font-bold transition-all">
            Limpar
          </button>
          <button onClick={exportarPDF}
            className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-sm font-bold transition-all">
            Exportar PDF
          </button>
        </div>
        {filterTeacher && (
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs text-gray-500">
              {pagaveis.length} aula(s) ({totalHoras.toFixed(1)}h) pagável(is) nesse filtro · {fmtMoeda(valorCalculado)} calculado pra {selectedTeacher?.name}
              {pagSemMarcacao > 0 && <span className="text-yellow-600 font-bold"> · ⚠ {pagSemMarcacao} sem marcação</span>}
              {descontosLista.length > 0 && <span className="text-red-600 font-bold"> · desconto de {descontosLista.length} aula(s): −{fmtMoeda(descontoValor)} → {fmtMoeda(valorAPagar)} a pagar</span>}
            </span>
            <button onClick={abrirPagamento}
              className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-bold transition-all">
              <DollarSign size={14} /> Registrar Pagamento
            </button>
          </div>
        )}
      </div>

      {showPayPanel && selectedTeacher && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <p className="text-lg font-black text-gray-900">💰 Pagamento — {selectedTeacher.name}</p>
              <button onClick={() => setShowPayPanel(false)} className="p-2 hover:bg-gray-100 rounded-xl text-gray-400"><X size={18} /></button>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 mb-3 text-xs text-gray-600 space-y-1">
              <p className="font-bold text-gray-800">{pagaveis.length} aula(s) / {totalHoras.toFixed(1)}h no filtro atual (presentes: {pagPresentes}, justificadas: {pagJustificadas}, faltas: {pagFaltas}, feriados: {pagFeriados})</p>
              {pagLiberadas > 0 && <p className="text-gray-500 mt-1">{pagLiberadas} falta(s) com professora liberada — não entram na conta.</p>}
              {pagVagasSubstituidas > 0 && <p className="text-gray-500 mt-1">{pagVagasSubstituidas} vaga(s) substituída(s) por outro aluno — a professora deu a aula, que conta na linha do substituto.</p>}
              {pagRepoJaPagas > 0 && <p className="text-gray-500 mt-1">{pagRepoJaPagas} reposição(ões) de aula já paga — não entram na conta.</p>}
              <p>Grade mensal: {gradeMensal} aulas · Valor por aula: {fmtMoeda(valorPorAula)}</p>
              {descontosLista.length > 0 && (
                <p className="text-red-600 font-bold">Desconto: {descontosLista.length} aula(s) já paga(s) sem reposição (−{fmtMoeda(descontoValor)}). Calculado {fmtMoeda(valorCalculado)} → a pagar {fmtMoeda(valorAPagar)}.</p>
              )}
              {pagSemMarcacao > 0 && (
                <div className="text-yellow-600">
                  <p className="font-bold">⚠ {pagSemMarcacao} aula(s) já aconteceram sem marcação — não contam aqui:</p>
                  <ul className="mt-1 space-y-0.5">
                    {pagSemMarcacaoLista.map((s: any) => (
                      <li key={s.id}>• {new Date(s.date + 'T00:00:00').toLocaleDateString('pt-BR')} às {s.start_time} — {s.student_name}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Valor (R$)</label>
                <input type="number" step="0.01" value={payAmount} onChange={e => setPayAmount(e.target.value)}
                  className="w-full bg-gray-50 border border-purple-200 text-purple-700 font-bold rounded-xl py-2.5 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
              </div>
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Observações</label>
                <input type="text" value={payNotes} onChange={e => setPayNotes(e.target.value)} placeholder="opcional"
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
              </div>
            </div>
            {payDone ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-green-600 font-bold text-sm"><Check size={16} /> Pago e lançado em Saídas</div>
                <button onClick={desfazerPagamentoAulas} disabled={undoingPay}
                  className="self-start px-3 py-1.5 border border-red-300 text-red-600 rounded-lg text-xs font-bold hover:bg-red-50">
                  {undoingPay ? 'Desfazendo...' : '↩ Desfazer este pagamento'}
                </button>
              </div>
            ) : (
              <button onClick={registrarPagamentoAulas} disabled={savingPay || !payAmount}
                className="w-full py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-bold transition-all disabled:opacity-50">
                {savingPay ? 'Registrando...' : 'Confirmar Pagamento'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Lista */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="font-black text-gray-900 flex items-center gap-2">
            <BookOpen size={18} className="text-purple-500" /> Todas as Aulas
          </h2>
          <span className="text-xs text-gray-400 font-bold">{filtered.length} resultado(s)</span>
        </div>

        {loading ? (
          <div className="flex justify-center py-12"><div className="w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <BookOpen size={48} className="text-gray-200 mx-auto mb-4" />
            <p className="text-gray-400 font-bold">Nenhuma aula encontrada.</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-50">
            {filtered.map(s => {
              const status = getStatusLabel(s);
              const attendance = getAttendanceLabel(s);
              return (
                <div key={s.id} className="p-4 flex items-center gap-4 hover:bg-gray-50 transition-all flex-wrap">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-gray-900 text-sm">{s.subject || 'Aula'}</p>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${status.color}`}>{status.label}</span>
                      {attendance && <span className={`text-[10px] font-black ${attendance.color}`}>{attendance.label}</span>}
                      {vagaSubstituidaPor(s) ? (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          Vaga substituída por {vagaSubstituidaPor(s)}
                        </span>
                      ) : (s.status === 'falta_confirmada' && s.professor_liberado && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-gray-200 text-gray-700">
                          Professora Liberada
                        </span>
                      ))}
                      {substituindoQuem(s) && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">
                          Substituindo {substituindoQuem(s)}
                        </span>
                      )}
                      {professoraSubstituida(s) && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                          Substituindo a professora {professoraSubstituida(s)}
                        </span>
                      )}
                      {s.reposicao_pendente && <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">Reposicao Pendente</span>}
                    </div>
                    <div className="flex gap-3 mt-1 flex-wrap text-xs text-gray-400">
                      {s.date && <span className="flex items-center gap-1"><Calendar size={11} />{new Date(s.date + 'T00:00:00').toLocaleDateString('pt-BR')}</span>}
                      {s.start_time && <span className="flex items-center gap-1"><Clock size={11} />{s.start_time}{s.end_time ? ' - ' + s.end_time : ''}</span>}
                      {s.student_name && <span className="flex items-center gap-1"><User size={11} />{s.student_name}</span>}
                      {s.teacher_name && <span>Prof: {s.teacher_name}</span>}
                    </div>
                    {s.motivo_falta && (
                      <div className="mt-1 text-xs text-gray-500">📝 {s.motivo_falta}</div>
                    )}
                    {(s.status === 'reposicao_marcada' || s.status === 'reposicao_concluida') && !((s.reposicao_de_ids && s.reposicao_de_ids.length > 0) || s.reposicao_de_id) && (() => {
                      const vinc = schedules.find(x => (x.reposicao_de_ids && x.reposicao_de_ids.includes(s.id)) || x.reposicao_de_id === s.id);
                      return vinc ? (
                        <div className="mt-1 text-xs text-green-600 font-bold">
                          ↳ Reposição em {new Date(vinc.date + 'T00:00:00').toLocaleDateString('pt-BR')}{vinc.start_time ? ' às ' + vinc.start_time : ''}{vinc.status === 'concluido' && vinc.admin_confirmed ? ' — dada' : ' — agendada, aguardando confirmar'}
                        </div>
                      ) : (
                        <div className="mt-1 text-xs text-red-500 font-bold">
                          ⚠ Sem aula de reposição vinculada no sistema
                        </div>
                      );
                    })()}
                    {((s.reposicao_de_ids && s.reposicao_de_ids.length > 0) || s.reposicao_de_id) && (() => {
                      const origIds = (s.reposicao_de_ids && s.reposicao_de_ids.length > 0) ? s.reposicao_de_ids : [s.reposicao_de_id];
                      const origs = origIds.map((oid: string) => schedules.find((x: any) => x.id === oid)).filter(Boolean);
                      if (origs.length === 0) return null;
                      return (
                        <div className="mt-1 text-xs text-green-600 font-bold">
                          {origs.map((o: any) => (
                            <div key={o.id}>
                              ↳ Reposição da aula de {new Date(o.date + 'T00:00:00').toLocaleDateString('pt-BR')} com {o.teacher_name || 'professor(a)'}{o.motivo_falta ? ' — Motivo: ' + o.motivo_falta : ''}
                              {o.date && o.date < '2026-07-27' && <span className="text-gray-400 font-normal"> (já paga anteriormente)</span>}
                              {o.date && o.date >= '2026-07-27' && o.date <= '2026-07-31' && <span className="text-gray-400 font-normal"> (original do recesso — conta)</span>}
                              {o.date && o.date > '2026-07-31' && o.attendance_status && !o.professor_liberado && <span className="text-gray-400 font-normal"> (já paga na aula original — não conta)</span>}
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="flex gap-2 flex-wrap shrink-0">
                    {s.status === 'aguardando_confirmacao' && (
                      <>
                        <button onClick={() => confirmLesson(s.id)} className="px-3 py-1.5 bg-green-100 hover:bg-green-200 text-green-700 rounded-lg text-xs font-bold transition-all">Confirmar</button>
                        <button onClick={() => rejectLesson(s.id)} className="px-3 py-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg text-xs font-bold transition-all">Recusar</button>
                      </>
                    )}
                    {(s.attendance_status === 'falta' || s.attendance_status === 'Ausente') && s.status !== 'falta_confirmada' && (
                      <>
                        <button onClick={async () => {
                          await supabase.from('schedules').update({ status: 'falta_confirmada' }).eq('id', s.id);
                          await supabase.from('absences').insert({ student_name: s.student_name, student_id: s.student_id, schedule_id: s.id, absence_date: s.date, notified_advance: false, created_at: new Date().toISOString() });
                          toast.success('Falta confirmada!');
                          fetchData();
                        }} className="px-3 py-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg text-xs font-bold transition-all">
                          Confirmar Falta
                        </button>
                        <button onClick={() => markNotified(s.id, false)} className="px-3 py-1.5 bg-yellow-100 hover:bg-yellow-200 text-yellow-700 rounded-lg text-xs font-bold transition-all">
                          Justificar
                        </button>
                      </>
                    )}
                    {(s.attendance_status === 'justificada' || s.attendance_status === 'Justificada') && !s.reposicao_pendente && s.status !== 'concluido' && s.status !== 'reposicao_concluida' && s.status !== 'reposicao_marcada' && (
                      <>
                        <button onClick={() => markNotified(s.id, true)} className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-lg text-xs font-bold transition-all">
                          Marcar Falta
                        </button>
                        {s.status !== 'reposicao_marcada' && <button onClick={() => markReposicao(s.id)} className="px-3 py-1.5 bg-blue-100 hover:bg-blue-200 text-blue-700 rounded-lg text-xs font-bold transition-all">
                          Reposicao
                        </button>}
                      </>
                    )}
                    {s.reposicao_pendente && (
                      <button onClick={() => { setShowRemarcarModal(s); setRemarcarData({ date: '', start_time: s.start_time || '08:00', end_time: s.end_time || '09:00', notes: 'Reposicao da aula de ' + (s.date || '') }); }}
                        className="px-3 py-1.5 bg-purple-100 hover:bg-purple-200 text-purple-700 rounded-lg text-xs font-bold transition-all">
                        Remarcar
                      </button>
                    )}
                    <button onClick={async () => {
                      if (!confirm('Excluir esta aula do controle?')) return;
                      await supabase.from('schedules').delete().eq('id', s.id);
                      fetchData();
                    }} className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-lg text-xs font-bold transition-all">
                      Excluir
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showRemarcarModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-black text-gray-900">Remarcar Aula</h2>
              <button onClick={() => setShowRemarcarModal(null)} className="p-2 hover:bg-gray-100 rounded-xl text-gray-400">
                <X size={20} />
              </button>
            </div>
            <div className="p-4 bg-purple-50 rounded-2xl mb-4">
              <p className="font-black text-gray-900">{showRemarcarModal.subject}</p>
              <p className="text-sm text-gray-500">{showRemarcarModal.student_name} - Prof: {showRemarcarModal.teacher_name}</p>
              <p className="text-xs text-gray-400 mt-1">Aula original: {showRemarcarModal.date ? new Date(showRemarcarModal.date + 'T00:00:00').toLocaleDateString('pt-BR') : ''}</p>
            </div>
            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Professor</label>
                <select value={(remarcarData as any).teacher_id || showRemarcarModal.teacher_id || ''}
                  onChange={e => setRemarcarData(r => ({ ...r, teacher_id: e.target.value } as any))}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300">
                  <option value="">Mesmo professor ({showRemarcarModal.teacher_name})</option>
                  {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Nova Data</label>
                <input type="date" value={remarcarData.date} onChange={e => setRemarcarData(r => ({ ...r, date: e.target.value }))}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Inicio</label>
                  <input type="time" value={remarcarData.start_time} onChange={e => setRemarcarData(r => ({ ...r, start_time: e.target.value }))}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
                </div>
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Fim</label>
                  <input type="time" value={remarcarData.end_time} onChange={e => setRemarcarData(r => ({ ...r, end_time: e.target.value }))}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1.5">Observacao</label>
                <textarea rows={3} value={remarcarData.notes} onChange={e => setRemarcarData(r => ({ ...r, notes: e.target.value }))}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-purple-300" />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowRemarcarModal(null)} className="flex-1 py-3 border border-gray-200 text-gray-600 rounded-xl text-sm font-bold">Cancelar</button>
              <button onClick={remarcarAula} disabled={savingRemarcar || !remarcarData.date}
                className="flex-1 py-3 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2">
                {savingRemarcar ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : null}
                {savingRemarcar ? 'Salvando...' : 'Confirmar Remarcacao'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';
import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Plus, Search, Notebook, Trash2, Edit3, X } from 'lucide-react';

// Pastas por aluno do Planejamento: cada aluno tem uma aba e tudo o que for anotado
// sobre ele e anexado na mesma pasta, com a data (linha do tempo). Tabela: student_folder_entries.

interface Entry {
  id: string;
  teacher_id: string;
  student_id: string | null;
  student_name: string;
  content: string;
  entry_date: string; // YYYY-MM-DD
  created_at: string;
  updated_at: string;
}

interface Pasta {
  key: string;
  student_id: string | null;
  name: string;
}

const GERAL = 'geral';
const PARTICULAS = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);

const keyOf = (studentId: string | null, name: string) => studentId || `nome:${name.trim().toLowerCase()}`;

// "Gabriel José Távora Vitiello" -> "Gabriel Vitiello"
const nomeCurto = (name: string) => {
  const t = name.trim().split(/\s+/).filter(Boolean);
  if (t.length <= 2) return name.trim();
  const ultimo = [...t].reverse().find((x) => !PARTICULAS.has(x.toLowerCase())) || t[t.length - 1];
  return `${t[0]} ${ultimo}`;
};

const iniciais = (name: string) => {
  const t = name.trim().split(/\s+/).filter((x) => !PARTICULAS.has(x.toLowerCase()));
  return ((t[0]?.[0] || '') + (t.length > 1 ? t[t.length - 1][0] : '')).toUpperCase();
};

const fmtData = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export default function StudentFolders({ user, renderGeral }: { user?: any; renderGeral: (tabs: ReactNode) => ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<string>(GERAL);
  const [abertas, setAbertas] = useState<Pasta[]>([]); // pastas abertas pelo "+ Aluno" ainda sem anotação
  const [texto, setTexto] = useState('');
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editTexto, setEditTexto] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [alunos, setAlunos] = useState<{ id: string; name: string }[]>([]);
  const [buscaAluno, setBuscaAluno] = useState('');

  const fetchEntries = async () => {
    const { data, error } = await supabase
      .from('student_folder_entries')
      .select('*')
      .eq('teacher_id', user?.id)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) toast.error('Não foi possível carregar as pastas');
    setEntries((data as Entry[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchEntries(); }, []);

  const pastas: Pasta[] = useMemo(() => {
    const map = new Map<string, Pasta>();
    for (const e of entries) {
      const k = keyOf(e.student_id, e.student_name);
      if (!map.has(k)) map.set(k, { key: k, student_id: e.student_id, name: e.student_name });
    }
    for (const p of abertas) if (!map.has(p.key)) map.set(p.key, p);
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [entries, abertas]);

  // rótulo curto; se dois alunos ficarem com o mesmo rótulo, usa o nome inteiro
  const rotulos = useMemo(() => {
    const curtos = pastas.map((p) => nomeCurto(p.name).toLowerCase());
    const r = new Map<string, string>();
    pastas.forEach((p, i) => r.set(p.key, curtos.filter((c) => c === curtos[i]).length > 1 ? p.name : nomeCurto(p.name)));
    return r;
  }, [pastas]);

  const pastaAtiva = pastas.find((p) => p.key === active) || null;
  const entradasDaPasta = pastaAtiva ? entries.filter((e) => keyOf(e.student_id, e.student_name) === pastaAtiva.key) : [];

  const anexar = async () => {
    if (!pastaAtiva || !texto.trim()) return;
    setSaving(true);
    const { error } = await supabase.from('student_folder_entries').insert({
      teacher_id: user?.id,
      student_id: pastaAtiva.student_id,
      student_name: pastaAtiva.name,
      content: texto.trim(),
      entry_date: hojeSP(),
    });
    setSaving(false);
    if (error) { toast.error('Não foi possível anexar a anotação'); return; }
    setTexto('');
    toast.success('Anotação anexada na pasta!');
    fetchEntries();
  };

  const salvarEdicao = async (id: string) => {
    if (!editTexto.trim()) { toast.error('A anotação não pode ficar vazia'); return; }
    const { error } = await supabase
      .from('student_folder_entries')
      .update({ content: editTexto.trim(), updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) { toast.error('Não foi possível salvar'); return; }
    setEditId(null);
    toast.success('Anotação atualizada!');
    fetchEntries();
  };

  const excluir = async (id: string) => {
    if (!confirm('Excluir esta anotação da pasta?')) return;
    const { error } = await supabase.from('student_folder_entries').delete().eq('id', id);
    if (error) { toast.error('Não foi possível excluir'); return; }
    toast.success('Anotação excluída');
    fetchEntries();
  };

  const abrirPicker = async () => {
    setBuscaAluno('');
    setShowPicker(true);
    if (alunos.length === 0) {
      const { data } = await supabase.from('students').select('id, name').eq('status', 'Ativo').order('name');
      setAlunos(((data as any[]) || []).map((s) => ({ id: s.id, name: (s.name || '').trim() })));
    }
  };

  const escolherAluno = (s: { id: string; name: string }) => {
    const p: Pasta = { key: keyOf(s.id, s.name), student_id: s.id, name: s.name };
    setAbertas((prev) => (prev.some((x) => x.key === p.key) ? prev : [...prev, p]));
    setActive(p.key);
    setShowPicker(false);
  };

  const tabsStrip = (
    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
      <button onClick={() => setActive(GERAL)}
        className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold border transition-all ${active === GERAL ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-gray-200 text-gray-500 hover:border-purple-300'}`}>
        Geral
      </button>
      {pastas.map((p) => (
        <button key={p.key} onClick={() => { setActive(p.key); setEditId(null); }} title={p.name}
          className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold border transition-all ${active === p.key ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-gray-200 text-gray-500 hover:border-purple-300'}`}>
          {rotulos.get(p.key)}
        </button>
      ))}
      <button onClick={abrirPicker}
        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-dashed border-purple-300 text-purple-600 hover:bg-purple-50 transition-all">
        + Aluno
      </button>
    </div>
  );

  const picker = showPicker && (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col">
        <div className="p-5 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-black text-gray-900">Abrir pasta de aluno</h2>
          <button onClick={() => setShowPicker(false)} className="p-2 hover:bg-gray-100 rounded-xl text-gray-400"><X size={20} /></button>
        </div>
        <div className="p-4 border-b border-gray-100">
          <div className="relative">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={buscaAluno} onChange={(e) => setBuscaAluno(e.target.value)} placeholder="Buscar aluno..." autoFocus
              className="w-full pl-11 pr-4 py-3 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-300" />
          </div>
        </div>
        <div className="overflow-y-auto p-2">
          {alunos.filter((s) => !buscaAluno || s.name.toLowerCase().includes(buscaAluno.toLowerCase())).map((s) => (
            <button key={s.id} onClick={() => escolherAluno(s)}
              className="w-full text-left px-4 py-3 rounded-xl text-sm text-gray-700 hover:bg-purple-50 font-medium">
              {s.name}
            </button>
          ))}
          {alunos.length === 0 && <p className="text-center text-sm text-gray-400 py-6">Carregando alunos...</p>}
        </div>
      </div>
    </div>
  );

  if (active === GERAL || !pastaAtiva) {
    return <>{renderGeral(tabsStrip)}{picker}</>;
  }

  const ultima = entradasDaPasta[0]?.entry_date;
  return (
    <div className="space-y-5 pb-12">
      <div className="flex items-center gap-3 bg-white p-6 rounded-2xl border border-gray-100 shadow-sm">
        <div className="w-11 h-11 rounded-2xl bg-purple-50 flex items-center justify-center text-purple-600"><Notebook size={22} /></div>
        <div>
          <h1 className="text-xl font-bold text-gray-900">Meu Planejamento</h1>
          <p className="text-xs text-gray-400">Notas, lembretes e planos de aula</p>
        </div>
      </div>

      {tabsStrip}

      <div className="flex items-center gap-3 px-1">
        <div className="w-9 h-9 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-xs font-black">{iniciais(pastaAtiva.name)}</div>
        <div>
          <h2 className="font-bold text-gray-900 text-base">Pasta de {pastaAtiva.name}</h2>
          <p className="text-[11px] text-gray-400">
            {entradasDaPasta.length === 0
              ? 'Nenhuma anotação ainda'
              : `${entradasDaPasta.length} ${entradasDaPasta.length === 1 ? 'anotação' : 'anotações'} · última em ${fmtData(ultima!).slice(0, 5)}`}
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} placeholder="Escrever anotação..."
          className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm resize-none focus:outline-none focus:ring-2 focus:ring-purple-300" />
        <div className="flex items-center justify-between mt-3">
          <span className="text-[11px] text-gray-400">Entra na pasta com a data de hoje</span>
          <button onClick={anexar} disabled={saving || !texto.trim()}
            className="flex items-center gap-2 px-4 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition-all">
            <Plus size={16} /> {saving ? 'Anexando...' : 'Anexar'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-8"><div className="w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
      ) : (
        <div className="space-y-3">
          {entradasDaPasta.map((e, i) => (
            <div key={e.id} className="flex gap-3">
              <div className="flex flex-col items-center w-3 shrink-0">
                <span className="w-2.5 h-2.5 rounded-full bg-purple-600 mt-1.5" />
                {i < entradasDaPasta.length - 1 && <span className="flex-1 w-0.5 bg-purple-100 mt-1" />}
              </div>
              <div className="flex-1 min-w-0 bg-white rounded-xl border border-gray-100 p-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-black text-purple-600">{fmtData(e.entry_date)}</span>
                  {editId !== e.id && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => { setEditId(e.id); setEditTexto(e.content); }} className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-400"><Edit3 size={14} /></button>
                      <button onClick={() => excluir(e.id)} className="p-1.5 hover:bg-red-50 rounded-lg text-gray-400 hover:text-red-500"><Trash2 size={14} /></button>
                    </div>
                  )}
                </div>
                {editId === e.id ? (
                  <div className="space-y-2">
                    <textarea value={editTexto} onChange={(ev) => setEditTexto(ev.target.value)} rows={4}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm resize-none focus:outline-none focus:ring-2 focus:ring-purple-300" />
                    <div className="flex gap-2">
                      <button onClick={() => setEditId(null)} className="flex-1 py-2 border border-gray-200 text-gray-600 rounded-lg text-xs font-bold hover:bg-gray-50">Cancelar</button>
                      <button onClick={() => salvarEdicao(e.id)} className="flex-1 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold">Salvar</button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-600 whitespace-pre-wrap leading-relaxed">{e.content}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {picker}
    </div>
  );
}

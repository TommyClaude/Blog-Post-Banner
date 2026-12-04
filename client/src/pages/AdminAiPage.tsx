// Administration of the AI providers: API keys, models, prices, budgets and what has been spent.
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { MAKERS, modelName, type AiSettingsDto, type ModelVotesDto, type ProviderId, type ProviderSettingsDto, type UsageDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { Button, confirmDialog, cx, ErrorNote, Field, Segmented, Spinner, Tip, toast } from '../components/ui';
import { locale, t } from '../i18n';

const usd = (value: number) => {
  // Small amounts keep more decimals so a single request does not read as $0.00.
  const digits = value > 0 && value < 1 ? 4 : 2;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const count = (value: number) => value.toLocaleString(locale());

// Vietnamese wording, translated where it is shown.
const KEY_SOURCES: Record<NonNullable<ProviderSettingsDto['keySource']>, string> = {
  saved: 'Đã lưu API key trong ứng dụng',
  env: 'Dùng API key từ biến môi trường của máy chủ',
  profile: 'Dùng phiên đăng nhập "ant auth login" trên máy chủ',
};

/** A model's label from the server; the one made up for a model not in the list ends in " — đang dùng". */
const modelLabel = (label: string) => {
  const suffix = ' — đang dùng';
  return label.endsWith(suffix) ? `${label.slice(0, -suffix.length)} — ${t('đang dùng')}` : t(label);
};

/** Claude's effort levels, lowest first. Labels are Vietnamese, translated where they are shown. */
const EFFORTS: Array<{ value: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; label: string }> = [
  { value: 'low', label: 'low — nhanh và rẻ nhất' },
  { value: 'medium', label: 'medium — cân bằng (mặc định)' },
  { value: 'high', label: 'high — kỹ hơn, khuyên dùng khi cần hình đẹp' },
  { value: 'xhigh', label: 'xhigh — rất kỹ, chậm (vài phút mỗi mẫu)' },
  { value: 'max', label: 'max — chậm nhất (có thể hơn 10 phút), không khuyên dùng' },
];

/** "" stands for "use the default", which the server stores as null. */
const numberOrNull = (text: string): number | null => {
  const value = Number(text.replace(',', '.'));
  return text.trim() === '' || !Number.isFinite(value) || value < 0 ? null : value;
};

function UsageRow({ label, usage }: { label: string; usage: UsageDto }) {
  return (
    <tr>
      <td>{t(label)}</td>
      <td className="num">{count(usage.requests)}</td>
      <td className="num">{count(usage.failed)}</td>
      <td className="num">{count(usage.inputTokens)}</td>
      <td className="num">{count(usage.outputTokens)}</td>
      <td className="num">{count(usage.images)}</td>
      <td className="num">
        <strong>{usd(usage.costUsd)}</strong>
      </td>
    </tr>
  );
}

function ProviderCard({ provider, hidden, onChange }: { provider: ProviderSettingsDto; hidden: boolean; onChange(settings: AiSettingsDto): void }) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(provider.model);
  const [compareModel, setCompareModel] = useState(provider.compareModel ?? '');
  const [priceIn, setPriceIn] = useState(provider.customPrice ? String(provider.priceIn) : '');
  const [priceOut, setPriceOut] = useState(provider.customPrice ? String(provider.priceOut) : '');
  const [budget, setBudget] = useState(provider.customBudget ? String(provider.budgetUsd) : '');
  const [quality, setQuality] = useState(provider.quality);
  const [effort, setEffort] = useState(provider.effort ?? 'medium');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const perBanner = provider.id === 'anthropic';
  const left = Math.max(0, provider.budgetUsd - provider.month.costUsd);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setTest(null);
    try {
      const settings = await api.put<AiSettingsDto>(`/api/admin/ai/${provider.id}`, {
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        model: model.trim() && model.trim() !== provider.defaultModel ? model.trim() : null,
        compareModel: compareModel && compareModel !== model ? compareModel : null,
        priceIn: numberOrNull(priceIn),
        priceOut: numberOrNull(priceOut),
        budgetUsd: numberOrNull(budget),
        ...(perBanner ? { effort } : { quality }),
      });
      setApiKey('');
      onChange(settings);
      toast(t('Đã lưu cài đặt {provider}.', { provider: provider.label }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    const ok = await confirmDialog({
      title: t('Xóa API key?'),
      message: t('API key của {provider} đã lưu trong ứng dụng sẽ bị xóa.', { provider: provider.label }),
      confirmLabel: t('Xóa API key'),
      danger: true,
    });
    if (!ok) return;
    try {
      onChange(await api.put<AiSettingsDto>(`/api/admin/ai/${provider.id}`, { apiKey: null }));
      setTest(null);
      toast(t('Đã xóa API key.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      setTest(await api.post<{ ok: boolean; message: string }>(`/api/admin/ai/${provider.id}/test`));
    } catch (err) {
      setTest({ ok: false, message: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="provider-card" data-provider={provider.id} role="tabpanel" aria-labelledby={`provider-tab-${provider.id}`} hidden={hidden}>
      <header className="provider-head">
        <div>
          <h2>{provider.label}</h2>
          <p>{t(provider.purpose)}</p>
        </div>
        <span className={cx('tag', provider.keySource ? 'tag-ok' : 'tag-danger')}>
          {provider.keySource ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />}
          {provider.keySource ? `${t(KEY_SOURCES[provider.keySource])}${provider.keyHint ? ` (••••${provider.keyHint})` : ''}` : t('Chưa có API key')}
        </span>
      </header>

      <form className="provider-form" onSubmit={(e) => void save(e)}>
        <Field
          label="API key"
          hint={
            <a className="key-link" href={provider.keyUrl} target="_blank" rel="noreferrer noopener">
              {t('Tạo API key')} <ExternalLink size={12} />
            </a>
          }
          className="span-2"
        >
          <div className="input-icon">
            <KeyRound size={15} />
            <input
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={provider.keySource === 'saved' ? `••••••••${provider.keyHint ?? ''}` : t('Dán API key vào đây')}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </Field>
        <Field label="Model">
          <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {modelLabel(m.label)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={
            <>
              {t('Model thứ 2 để so sánh')}
              <Tip text={t('Khi chọn, tab “Tự động” có thêm lựa chọn tạo một mẫu bằng model này bên cạnh model chính, để so sánh kết quả. Mỗi mẫu tính chi phí riêng.')} />
            </>
          }
        >
          <select className="input" value={compareModel === model ? '' : compareModel} onChange={(e) => setCompareModel(e.target.value)}>
            <option value="">{t('Không dùng')}</option>
            {provider.models
              .filter((m) => m.id !== model)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {modelLabel(m.label)}
                </option>
              ))}
          </select>
        </Field>
        {perBanner ? (
          <Field
            className="span-2"
            label={
              <>
                {t('Effort (mức suy nghĩ)')}
                <Tip text={t('Claude suy nghĩ kỹ đến đâu khi vẽ hình minh họa. Effort cao hơn thường cho bố cục và hình đẹp hơn, nhưng chậm hơn và tốn nhiều token hơn.')} />
              </>
            }
          >
            <select className="input" value={effort} onChange={(e) => setEffort(e.target.value as typeof effort)}>
              {EFFORTS.map((e) => (
                <option key={e.value} value={e.value}>
                  {t(e.label)}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div className="field span-2">
            <span className="field-label">
              {t('Chất lượng hình')}
              <Tip
                text={
                  provider.id === 'openai'
                    ? t('Chất lượng cao: ChatGPT vẽ kỹ hơn (quality "high"), hình chi tiết và sạch hơn nhưng chậm hơn và tốn hơn vài lần mỗi hình. Không đổi kích thước hình.')
                    : t('Chất lượng cao: Gemini suy nghĩ kỹ trước khi vẽ (thinking "high"), bố cục và độ gọn của hình tốt hơn nhưng chậm hơn và tốn thêm token suy nghĩ. Không đổi kích thước hình.')
                }
              />
            </span>
            <Segmented<'standard' | 'high'>
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'standard', label: t('Tiêu chuẩn') },
                { value: 'high', label: t('Chất lượng cao') },
              ]}
            />
          </div>
        )}
        <Field
          label={
            <>
              {t('Giá đầu vào (USD / 1 triệu token)')}
              <Tip text={t('Dùng để ước tính chi phí. Để trống để dùng giá mặc định của model.')} />
            </>
          }
        >
          <input className="input" inputMode="decimal" placeholder={String(provider.priceIn)} value={priceIn} onChange={(e) => setPriceIn(e.target.value)} />
        </Field>
        <Field
          label={
            <>
              {t('Giá đầu ra (USD / 1 triệu token)')}
              <Tip text={t('Dùng để ước tính chi phí. Để trống để dùng giá mặc định của model.')} />
            </>
          }
        >
          <input className="input" inputMode="decimal" placeholder={String(provider.priceOut)} value={priceOut} onChange={(e) => setPriceOut(e.target.value)} />
        </Field>
        <Field
          label={
            <>
              {t('Hạn mức mỗi tháng (USD)')}
              <Tip text={t('Chạm hạn mức thì công cụ ngừng gọi nhà cung cấp này đến hết tháng. Để trống để dùng mặc định {budget}.', { budget: `$${provider.defaultBudgetUsd}` })} />
            </>
          }
        >
          <input className="input budget-input" inputMode="decimal" placeholder={String(provider.defaultBudgetUsd)} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="provider-actions span-2">
          <Button type="submit" variant="primary" busy={busy}>
            {t('Lưu')}
          </Button>
          <Button busy={testing} disabled={!provider.keySource} onClick={() => void runTest()}>
            {t('Kiểm tra API key')}
          </Button>
          {provider.keySource === 'saved' && (
            <Button icon={<Trash2 size={14} />} onClick={() => void removeKey()}>
              {t('Xóa API key')}
            </Button>
          )}
          {test && (
            <span className={cx('test-result', test.ok ? 'is-ok' : 'is-error')}>
              {test.ok ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />} {test.message}
            </span>
          )}
        </div>
      </form>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('Đã dùng')}</th>
              <th className="num">{t('Lượt gọi')}</th>
              <th className="num">{t('Lỗi')}</th>
              <th className="num">{t('Token vào')}</th>
              <th className="num">{t('Token ra')}</th>
              <th className="num">{t('Số ảnh')}</th>
              <th className="num">{t('Chi phí ước tính')}</th>
            </tr>
          </thead>
          <tbody>
            <UsageRow label="Tháng này" usage={provider.month} />
            <UsageRow label="Từ trước đến nay" usage={provider.total} />
          </tbody>
        </table>
      </div>

      <div className="provider-foot">
        <span>
          {provider.unitCostUsd === null
            ? perBanner
              ? t('Chưa có dữ liệu để tính chi phí mỗi banner.')
              : t('Chưa có dữ liệu để tính chi phí mỗi ảnh.')
            : perBanner
              ? t('Trung bình mỗi banner: {cost}.', { cost: usd(provider.unitCostUsd) })
              : t('Trung bình mỗi ảnh: {cost}.', { cost: usd(provider.unitCostUsd) })}
        </span>
        <span className={cx(left === 0 && 'is-over')}>
          {/* The amount left and the units it buys are set in bold, so each sentence is split at its placeholder. */}
          {(() => {
            const [before, after] = t('Hạn mức tháng này: đã dùng {used} / {budget}, còn {left}', { used: usd(provider.month.costUsd), budget: usd(provider.budgetUsd) }).split('{left}');
            return (
              <>
                {before}
                <strong>{usd(left)}</strong>
                {after}
              </>
            );
          })()}
          {provider.unitsLeft !== null &&
            (() => {
              const n = provider.unitsLeft;
              const text = perBanner ? (n === 1 ? t('(khoảng 1 banner)') : t('(khoảng {count} banner)')) : n === 1 ? t('(khoảng 1 ảnh)') : t('(khoảng {count} ảnh)');
              const [before, after] = text.includes('{count}') ? text.split('{count}') : [text, ''];
              return (
                <>
                  {' '}
                  {before}
                  {text.includes('{count}') && <strong>{count(n)}</strong>}
                  {after}
                </>
              );
            })()}
          .{left === 0 && ` ${t('Đã chạm hạn mức: các yêu cầu tới nhà cung cấp này đang bị dừng.')}`}
        </span>
        <a href={provider.billingUrl} target="_blank" rel="noreferrer noopener">
          {t('Xem số dư thật ở trang thanh toán của nhà cung cấp')} <ExternalLink size={12} />
        </a>
      </div>
    </section>
  );
}

/** "Chat with AI" on or off for every user. */
function ChatSwitch({ on, onChange }: { on: boolean; onChange(settings: AiSettingsDto): void }) {
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      onChange(await api.put<AiSettingsDto>('/api/admin/ai/features', { chat: !on }));
      toast(on ? t('Đã tắt Chat với AI.') : t('Đã bật Chat với AI.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="feature-row">
      <div>
        <strong>{t('Chat với AI')}</strong>
        <p>{t('Khi tắt, trình chỉnh sửa chỉ còn phần tạo banner tự động: ẩn tab Chat với AI và nút chuyển sang chat.')}</p>
      </div>
      <label className="switch">
        <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={() => void toggle()} />
        <span className="switch-track" aria-hidden="true" />
        <span>{on ? t('Bật') : t('Tắt')}</span>
      </label>
    </div>
  );
}

/** Votes under this many say little yet; the rate is shown faded. */
const FEW_VOTES = 5;

function ModelVotes({ refreshKey }: { refreshKey: string }) {
  const [models, setModels] = useState<ModelVotesDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Loaded again when a provider's models change, so a new comparison model shows up.
  useEffect(() => {
    api
      .get<{ models: ModelVotesDto[] }>('/api/admin/ai/votes')
      .then((res) => setModels(res.models))
      .catch((err) => setError(errorMessage(err)));
  }, [refreshKey]);

  return (
    <section className="votes-card">
      <div className="votes-head">
        <h2>{t('Bình chọn mẫu')}</h2>
        <p>{t('Người dùng bấm 👍 / 👎 trên các mẫu AI thiết kế. Dựa vào đó để chọn model trong cài đặt của từng AI ở trên.')}</p>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!models && !error && <Spinner />}
      {models && (
        <div className="table-wrap">
          <table className="table votes-table">
            <thead>
              <tr>
                <th>{t('Model')}</th>
                <th className="num">{t('Mẫu đã tạo')}</th>
                <th className="num">
                  <ThumbsUp size={13} aria-label={t('Thích')} />
                </th>
                <th className="num">
                  <ThumbsDown size={13} aria-label={t('Không thích')} />
                </th>
                <th>{t('Tỉ lệ thích')}</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => {
                const votes = m.up + m.down;
                const rate = votes ? m.up / votes : null;
                return (
                  <tr key={`${m.provider}:${m.model}`} className={cx(m.removed && 'is-removed')}>
                    <td>
                      <strong>
                        {MAKERS[m.provider]} {modelName(m.model)}
                        {m.removed && (
                          <span className="tag" title={t('Model này không còn được cài đặt; số liệu được giữ để so sánh.')}>
                            {t('Đã gỡ')}
                          </span>
                        )}
                      </strong>
                      <small className="votes-model">{m.model}</small>
                    </td>
                    <td className="num">{count(m.generated)}</td>
                    <td className="num">{count(m.up)}</td>
                    <td className="num">{count(m.down)}</td>
                    <td>
                      {rate === null ? (
                        <span className="muted">{t('Chưa có phiếu')}</span>
                      ) : (
                        <span className={cx('votes-rate', votes < FEW_VOTES && 'is-few')} title={votes < FEW_VOTES ? t('Mới có {n} phiếu, chưa đủ để kết luận', { n: votes }) : undefined}>
                          <span className="votes-bar">
                            <span style={{ width: `${Math.round(rate * 100)}%` }} />
                          </span>
                          {Math.round(rate * 100)}%
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdminAiPage() {
  const [settings, setSettings] = useState<AiSettingsDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<ProviderId>('anthropic');

  useEffect(() => {
    api
      .get<AiSettingsDto>('/api/admin/ai')
      .then(setSettings)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const monthCost = settings?.providers.reduce((sum, p) => sum + p.month.costUsd, 0) ?? 0;
  const totalCost = settings?.providers.reduce((sum, p) => sum + p.total.costUsd, 0) ?? 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('Cài đặt AI')}</h1>
          <p>{t('API key, model và chi phí của từng nhà cung cấp AI.')}</p>
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!settings && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {settings && (
        <>
          <div className="stats">
            <div className="stat">
              <strong>{count(settings.bannersMonth)}</strong>
              <span>{t('Banner AI tạo tháng này')}</span>
            </div>
            <div className="stat">
              <strong>{count(settings.bannersTotal)}</strong>
              <span>{t('Banner AI tạo từ trước đến nay')}</span>
            </div>
            <div className="stat">
              <strong>{usd(monthCost)}</strong>
              <span>{t('Chi phí ước tính tháng này')}</span>
            </div>
            <div className="stat">
              <strong>{usd(totalCost)}</strong>
              <span>{t('Chi phí ước tính từ trước đến nay')}</span>
            </div>
          </div>
          <ChatSwitch on={settings.chatEnabled} onChange={setSettings} />
          <p className="muted">{t('Chi phí là số ước tính từ số token của từng lần gọi. “Còn lại” tính theo hạn mức tháng, không phải số dư thật.')}</p>
          <div className="provider-tabs" role="tablist" aria-label={t('Nhà cung cấp AI')}>
            {settings.providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                role="tab"
                id={`provider-tab-${provider.id}`}
                aria-selected={provider.id === active}
                className={cx('provider-tab', provider.id === active && 'is-active')}
                onClick={() => setActive(provider.id)}
              >
                <span className={cx('provider-dot', provider.keySource ? 'is-on' : 'is-off')} title={provider.keySource ? t('Đã có API key') : t('Chưa có API key')} />
                <span className="provider-tab-text">
                  <strong>{provider.label}</strong>
                  <small>
                    {provider.keySource ? t('{used} / {budget} tháng này', { used: usd(provider.month.costUsd), budget: usd(provider.budgetUsd) }) : t('Chưa có API key')}
                  </small>
                </span>
              </button>
            ))}
          </div>
          {/* Every panel stays mounted, so what was typed in one is still there after a look at another. */}
          {settings.providers.map((provider) => (
            <ProviderCard
              key={`${provider.id}:${provider.model}:${provider.compareModel}:${provider.priceIn}:${provider.priceOut}:${provider.budgetUsd}`}
              provider={provider}
              hidden={provider.id !== active}
              onChange={setSettings}
            />
          ))}
          <ModelVotes refreshKey={settings.providers.map((p) => `${p.model}:${p.compareModel}`).join('|')} />
        </>
      )}
    </div>
  );
}

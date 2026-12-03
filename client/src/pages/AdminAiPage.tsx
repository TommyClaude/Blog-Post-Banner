// Administration of the AI providers: API keys, models, prices, budgets and what has been spent.
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { AiSettingsDto, ProviderId, ProviderSettingsDto, UsageDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { Button, confirmDialog, cx, ErrorNote, Field, Spinner, toast } from '../components/ui';

const usd = (value: number) => {
  // Small amounts keep more decimals so a single request does not read as $0.00.
  const digits = value > 0 && value < 1 ? 4 : 2;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const count = (value: number) => value.toLocaleString('vi-VN');

const KEY_SOURCES: Record<NonNullable<ProviderSettingsDto['keySource']>, string> = {
  saved: 'Đã lưu khóa trong ứng dụng',
  env: 'Dùng khóa từ biến môi trường của máy chủ',
  profile: 'Dùng phiên đăng nhập "ant auth login" trên máy chủ',
};

/** "" stands for "use the default", which the server stores as null. */
const numberOrNull = (text: string): number | null => {
  const value = Number(text.replace(',', '.'));
  return text.trim() === '' || !Number.isFinite(value) || value < 0 ? null : value;
};

function UsageRow({ label, usage }: { label: string; usage: UsageDto }) {
  return (
    <tr>
      <td>{label}</td>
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
  const [priceIn, setPriceIn] = useState(provider.customPrice ? String(provider.priceIn) : '');
  const [priceOut, setPriceOut] = useState(provider.customPrice ? String(provider.priceOut) : '');
  const [budget, setBudget] = useState(provider.customBudget ? String(provider.budgetUsd) : '');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const unit = provider.id === 'anthropic' ? 'banner' : 'ảnh';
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
        priceIn: numberOrNull(priceIn),
        priceOut: numberOrNull(priceOut),
        budgetUsd: numberOrNull(budget),
      });
      setApiKey('');
      onChange(settings);
      toast(`Đã lưu cài đặt ${provider.label}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    const ok = await confirmDialog({ title: 'Xóa khóa API?', message: `Khóa của ${provider.label} đã lưu trong ứng dụng sẽ bị xóa.`, confirmLabel: 'Xóa khóa', danger: true });
    if (!ok) return;
    try {
      onChange(await api.put<AiSettingsDto>(`/api/admin/ai/${provider.id}`, { apiKey: null }));
      setTest(null);
      toast('Đã xóa khóa.');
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
          <p>{provider.purpose}</p>
        </div>
        <span className={cx('tag', provider.keySource ? 'tag-ok' : 'tag-danger')}>
          {provider.keySource ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />}
          {provider.keySource ? `${KEY_SOURCES[provider.keySource]}${provider.keyHint ? ` (••••${provider.keyHint})` : ''}` : 'Chưa có khóa API'}
        </span>
      </header>

      <form className="provider-form" onSubmit={(e) => void save(e)}>
        <Field
          label="Khóa API"
          hint={
            <>
              {provider.keySource === 'saved' ? 'Để trống nếu không đổi khóa. ' : ''}Khóa được mã hóa khi lưu và không bao giờ hiển thị lại.{' '}
              <a className="key-link" href={provider.keyUrl} target="_blank" rel="noreferrer noopener">
                Tạo khóa API của {provider.label} <ExternalLink size={12} />
              </a>
            </>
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
              placeholder={provider.keySource === 'saved' ? `••••••••${provider.keyHint ?? ''}` : 'Dán khóa API vào đây'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </Field>
        <Field label="Model" hint={model === provider.defaultModel ? 'Đang chọn model khuyên dùng.' : `Model khuyên dùng: ${provider.defaultModel}. Bấm Lưu để áp dụng.`}>
          <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Hạn mức mỗi tháng (USD)" hint={`Chạm hạn mức thì công cụ ngừng gọi nhà cung cấp này đến hết tháng. Để trống để dùng mặc định $${provider.defaultBudgetUsd}.`}>
          <input className="input budget-input" inputMode="decimal" placeholder={String(provider.defaultBudgetUsd)} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        <Field label="Giá đầu vào (USD / 1 triệu token)" hint={provider.customPrice ? 'Để trống để dùng lại giá mặc định của model.' : `Đang dùng giá mặc định của model: ${provider.priceIn}`}>
          <input className="input" inputMode="decimal" placeholder={String(provider.priceIn)} value={priceIn} onChange={(e) => setPriceIn(e.target.value)} />
        </Field>
        <Field label="Giá đầu ra (USD / 1 triệu token)" hint={provider.customPrice ? 'Để trống để dùng lại giá mặc định của model.' : `Đang dùng giá mặc định của model: ${provider.priceOut}`}>
          <input className="input" inputMode="decimal" placeholder={String(provider.priceOut)} value={priceOut} onChange={(e) => setPriceOut(e.target.value)} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="provider-actions span-2">
          <Button type="submit" variant="primary" busy={busy}>
            Lưu
          </Button>
          <Button busy={testing} disabled={!provider.keySource} onClick={() => void runTest()}>
            Kiểm tra khóa
          </Button>
          {provider.keySource === 'saved' && (
            <Button icon={<Trash2 size={14} />} onClick={() => void removeKey()}>
              Xóa khóa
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
              <th>Đã dùng</th>
              <th className="num">Lượt gọi</th>
              <th className="num">Lỗi</th>
              <th className="num">Token vào</th>
              <th className="num">Token ra</th>
              <th className="num">Ảnh</th>
              <th className="num">Chi phí ước tính</th>
            </tr>
          </thead>
          <tbody>
            <UsageRow label="Tháng này" usage={provider.month} />
            <UsageRow label="Từ trước đến nay" usage={provider.total} />
          </tbody>
        </table>
      </div>

      <div className="provider-foot">
        <span>{provider.unitCostUsd === null ? `Chưa có dữ liệu để tính chi phí mỗi ${unit}.` : `Trung bình mỗi ${unit}: ${usd(provider.unitCostUsd)}.`}</span>
        {
          <span className={cx(left === 0 && 'is-over')}>
            Hạn mức tháng này: đã dùng {usd(provider.month.costUsd)} / {usd(provider.budgetUsd)}, còn <strong>{usd(left)}</strong>
            {provider.unitsLeft !== null && (
              <>
                {' '}
                (khoảng <strong>{count(provider.unitsLeft)}</strong> {unit})
              </>
            )}
            .{left === 0 && ' Đã chạm hạn mức: các yêu cầu tới nhà cung cấp này đang bị dừng.'}
          </span>
        }
        <a href={provider.billingUrl} target="_blank" rel="noreferrer noopener">
          Xem số dư thật ở trang thanh toán của nhà cung cấp <ExternalLink size={12} />
        </a>
      </div>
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
          <h1>Cài đặt AI</h1>
          <p>Khóa API của các nhà cung cấp AI, model đang dùng và chi phí đã phát sinh từ công cụ này.</p>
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
              <span>Banner AI tạo tháng này</span>
            </div>
            <div className="stat">
              <strong>{count(settings.bannersTotal)}</strong>
              <span>Banner AI tạo từ trước đến nay</span>
            </div>
            <div className="stat">
              <strong>{usd(monthCost)}</strong>
              <span>Chi phí ước tính tháng này</span>
            </div>
            <div className="stat">
              <strong>{usd(totalCost)}</strong>
              <span>Chi phí ước tính từ trước đến nay</span>
            </div>
          </div>
          <p className="note">
            <span>
              Chi phí là số ước tính: công cụ ghi lại số token của từng lần gọi rồi nhân với giá ở dưới. Các nhà cung cấp không cho xem số dư tài khoản qua khóa API, nên "còn lại" được tính từ hạn mức tháng ở dưới (tháng dương lịch, giờ UTC), không phải số dư
              thật. Chi phí của các lượt gọi trước khi có trang này được tính lại theo giá hiện tại nên có thể cao hơn thực tế một chút.
            </span>
          </p>
          <div className="provider-tabs" role="tablist" aria-label="Nhà cung cấp AI">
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
                <span className={cx('provider-dot', provider.keySource ? 'is-on' : 'is-off')} title={provider.keySource ? 'Đã có khóa API' : 'Chưa có khóa API'} />
                <span className="provider-tab-text">
                  <strong>{provider.label}</strong>
                  <small>
                    {provider.keySource ? `${usd(provider.month.costUsd)} / ${usd(provider.budgetUsd)} tháng này` : 'Chưa có khóa API'}
                  </small>
                </span>
              </button>
            ))}
          </div>
          {/* Every panel stays mounted, so what was typed in one is still there after a look at another. */}
          {settings.providers.map((provider) => (
            <ProviderCard
              key={`${provider.id}:${provider.model}:${provider.priceIn}:${provider.priceOut}:${provider.budgetUsd}`}
              provider={provider}
              hidden={provider.id !== active}
              onChange={setSettings}
            />
          ))}
        </>
      )}
    </div>
  );
}

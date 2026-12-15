import { useEffect, useState } from 'react'
import {
  BottomSheet,
  BrandWordmark,
  Button,
  ChangeCounts,
  CodeBlock,
  ConnectionIndicator,
  DiffBlock,
  DisclosureRow,
  FileTypeIcon,
  HoverCard,
  IconFolderClose16,
  IconPlusOutline16,
  IconSearchOutline16,
  Input,
  JsonTree,
  LinkIcon,
  MarkdownText,
  Menu,
  Modal,
  OnboardingSurface,
  Pill,
  ReadBlock,
  ReferenceIcon,
  RiskConfirmation,
  SearchBlock,
  StateDot,
  Switch,
  Tag,
  TaskChecklist,
  TaskProgress,
  TerminalBlock,
  Toast,
  Tooltip,
  TraceAgentMark,
  TraceGlyph,
  WebBlock,
  type TagTone,
} from '@eddym06/traceagent-client-ui-primitives'
import css from './CatalogPage.module.css'
import { resolveCatalogCopy, type CatalogPaletteId } from './locales.ts'
import { TokenProposal, TypeComparison } from './TokenProposal.tsx'

const PALETTES: readonly CatalogPaletteId[] = ['light', 'dark', 'hc-light', 'hc-dark']
const TAG_TONES: readonly TagTone[] = ['outline', 'solid', 'neutral', 'quiet', 'success', 'info', 'warning', 'danger']

function initialPaletteFromUrl(): CatalogPaletteId {
  if (typeof window === 'undefined') return 'light'
  const raw = new URLSearchParams(window.location.search).get('palette')
  if (raw === 'light' || raw === 'dark' || raw === 'hc-light' || raw === 'hc-dark') {
    return raw
  }
  return 'light'
}

/**
 * Apply one of the four Hilo palettes directly to `document.body` attributes
 * without touching `localStorage` or persistent user settings.
 * @param palette - Target palette identifier.
 */
export function applyCatalogPalette(palette: CatalogPaletteId): void {
  if (typeof document === 'undefined') return
  const dark = palette === 'dark' || palette === 'hc-dark'
  const hc = palette === 'hc-light' || palette === 'hc-dark'
  if (dark) document.body.dataset.dsDarkTheme = ''
  else delete document.body.dataset.dsDarkTheme
  if (hc) document.body.dataset.taContrast = 'high'
  else delete document.body.dataset.taContrast
}

/**
 * Interactive `?catalog` primitive showcase rendering every Hilo primitive
 * and state across Light, Dark, High-Contrast Light, and High-Contrast Dark.
 */
export function CatalogPage() {
  const copy = resolveCatalogCopy()
  const [palette, setPalette] = useState<CatalogPaletteId>(initialPaletteFromUrl)
  const [pillActive, setPillActive] = useState(true)
  const [switchA, setSwitchA] = useState(true)
  const [switchB, setSwitchB] = useState(false)
  const [inputValue, setInputValue] = useState(copy.samples.inputDefaultValue)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuSelected, setMenuSelected] = useState('inspect')
  const [modalOpen, setModalOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [riskOpen, setRiskOpen] = useState(false)
  const [riskAck, setRiskAck] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [toastSeq, setToastSeq] = useState(0)
  const [disclosureOpen, setDisclosureOpen] = useState(true)

  useEffect(() => {
    applyCatalogPalette(palette)
  }, [palette])

  const tagLabels: Record<TagTone, string> = {
    outline: copy.samples.tagOutline,
    solid: copy.samples.tagSolid,
    neutral: copy.samples.tagNeutral,
    quiet: copy.samples.tagQuiet,
    success: copy.samples.tagSuccess,
    info: copy.samples.tagInfo,
    warning: copy.samples.tagWarning,
    danger: copy.samples.tagDanger,
  }

  return (
    <div className={css.root} data-catalog-root="">
      <header className={css.header}>
        <div className={css.brandGroup}>
          <div className={css.titleRow}>
            <BrandWordmark size={22} />
            <h1 className={css.title}>{copy.brandTitle}</h1>
          </div>
          <p className={css.subtitle}>{copy.subtitle}</p>
        </div>

        <div className={css.controls}>
          <div className={css.paletteGroup} role="group" aria-label={copy.paletteLabel}>
            {PALETTES.map(id => (
              <Pill
                key={id}
                active={palette === id}
                data-catalog-palette={id}
                aria-pressed={palette === id}
                onClick={() => { setPalette(id) }}
              >
                {copy.palettes[id]}
              </Pill>
            ))}
          </div>
        </div>
      </header>

      <nav className={css.nav} aria-label={copy.navLabel}>
        <a className={css.navLink} href="#catalog-actions">{copy.sections.actions}</a>
        <a className={css.navLink} href="#catalog-overlays">{copy.sections.overlays}</a>
        <a className={css.navLink} href="#catalog-status">{copy.sections.status}</a>
        <a className={css.navLink} href="#catalog-code">{copy.sections.code}</a>
        <a className={css.navLink} href="#catalog-markdown">{copy.sections.markdown}</a>
        <a className={css.navLink} href="#catalog-brand">{copy.sections.brand}</a>
        <a className={css.navLink} href="#catalog-proposal">{copy.sections.proposal}</a>
        <a className={css.navLink} href="#catalog-type">{copy.sections.type}</a>
      </nav>

      <main className={css.main}>
        <section id="catalog-actions" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.actions}</h2>
          <div className={css.row}>
            <Button variant="primary">{copy.samples.buttonPrimary}</Button>
            <Button variant="ghost">{copy.samples.buttonGhost}</Button>
            <Button variant="outline">{copy.samples.buttonOutline}</Button>
            <Button variant="toolbar">{copy.samples.buttonToolbar}</Button>
            <Button variant="primary" size="sm" icon={<IconPlusOutline16 size={14} />}>
              {copy.samples.buttonSmall}
            </Button>
            <Button variant="outline" icon={<IconFolderClose16 size={14} />} aria-label={copy.samples.buttonIconAria} />
            <Button variant="primary" disabled>{copy.samples.buttonDisabled}</Button>
          </div>
          <div className={css.row}>
            <Pill active={!pillActive} onClick={() => { setPillActive(false) }}>{copy.samples.pillIdle}</Pill>
            <Pill active={pillActive} onClick={() => { setPillActive(true) }}>{copy.samples.pillActive}</Pill>
            {TAG_TONES.map(tone => (
              <Tag key={tone} tone={tone}>{tagLabels[tone]}</Tag>
            ))}
          </div>
          <div className={css.row}>
            <label className={css.switchRow}>
              <Switch checked={switchA} onChange={setSwitchA} label={copy.samples.switchOn} />
              <span>{copy.samples.switchOn}</span>
            </label>
            <label className={css.switchRow}>
              <Switch checked={switchB} onChange={setSwitchB} label={copy.samples.switchOff} />
              <span>{copy.samples.switchOff}</span>
            </label>
            <label className={css.switchRow}>
              <Switch
                checked={false}
                onChange={() => {}}
                disabled
                label={copy.samples.switchDisabled}
                title={copy.samples.switchDisabledTitle}
              />
              <span>{copy.samples.switchDisabled}</span>
            </label>
          </div>
          <div className={css.row}>
            <Input
              icon={<IconSearchOutline16 size={14} />}
              placeholder={copy.samples.inputPlaceholder}
              aria-label={copy.samples.inputAria}
              value={inputValue}
              onChange={(e) => { setInputValue(e.target.value) }}
            />
            <Input
              disabled
              placeholder={copy.samples.inputDisabledPlaceholder}
              aria-label={copy.samples.inputDisabledAria}
            />
          </div>
        </section>

        <section id="catalog-overlays" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.overlays}</h2>
          <div className={css.row}>
            <Menu
              open={menuOpen}
              onClose={() => { setMenuOpen(false) }}
              selectedId={menuSelected}
              onSelect={(id) => {
                setMenuSelected(id)
                setMenuOpen(false)
              }}
              anchor={(
                <Button variant="outline" onClick={() => { setMenuOpen(v => !v) }}>
                  {copy.samples.menuTrigger}
                </Button>
              )}
              items={[
                { type: 'label', id: 'grp', text: copy.samples.menuGroupLabel },
                { id: 'inspect', label: copy.samples.menuItemInspect },
                { id: 'pin', label: copy.samples.menuItemPin },
                { type: 'separator', id: 'sep' },
                { id: 'delete', label: copy.samples.menuItemDelete, danger: true },
              ]}
            />
            <Button variant="outline" onClick={() => { setModalOpen(true) }}>{copy.samples.openModal}</Button>
            <Button variant="outline" onClick={() => { setSheetOpen(true) }}>{copy.samples.openSheet}</Button>
            <Button variant="outline" onClick={() => { setRiskOpen(true) }}>{copy.samples.openRisk}</Button>
            <Button variant="primary" onClick={() => { setToastSeq(n => n + 1) }}>{copy.samples.toastTrigger}</Button>
            <Tooltip label={copy.samples.tooltipLabel}>
              <Button variant="ghost">{copy.samples.tooltipTrigger}</Button>
            </Tooltip>
            <HoverCard
              anchor={<Button variant="ghost">{copy.samples.hoverTrigger}</Button>}
              content={<span>{copy.samples.hoverCardText}</span>}
              copyText={copy.samples.hoverCardText}
              copyLabel={copy.samples.hoverCopyLabel}
              copiedLabel={copy.samples.hoverCopiedLabel}
            />
          </div>
          {/* The surface is a full-screen overlay that makes the page inert: it opens on demand, never at load. */}
          <div className={css.onboardingWrap}>
            <Button variant="outline" onClick={() => { setOnboardingOpen(true) }}>{copy.samples.openOnboarding}</Button>
            {onboardingOpen && (
              <OnboardingSurface>
                <h3 className={css.onboardingHeading}>{copy.samples.onboardingHeading}</h3>
                <p className={css.onboardingBody}>{copy.samples.onboardingBody}</p>
                <Button variant="primary" onClick={() => { setOnboardingOpen(false) }}>{copy.samples.closeOnboarding}</Button>
              </OnboardingSurface>
            )}
          </div>
        </section>

        <section id="catalog-status" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.status}</h2>
          <div className={css.row}>
            <StateDot state="done" />
            <StateDot state="warning" />
            <StateDot state="ongoing" />
            <StateDot state="error" />
            <StateDot state="idle" />
            <ChangeCounts added={12} removed={3} describeAdded={copy.samples.changeAdded} describeRemoved={copy.samples.changeRemoved} />
            <ChangeCounts added={5} describeAdded={copy.samples.changeAdded} describeRemoved={copy.samples.changeRemoved} />
          </div>
          <div className={css.row}>
            <ConnectionIndicator
              state="disconnected"
              disconnectedLabel={copy.samples.connectionDisconnected}
              reconnectLabel={copy.samples.connectionReconnect}
              connectingLabel={copy.samples.connectionConnecting}
              recoveredLabel={copy.samples.connectionRecovered}
              reconnectActionLabel={copy.samples.connectionReconnectAria}
              restartActionLabel={copy.samples.connectionRestartAria}
              onReconnect={() => {}}
            />
            <ConnectionIndicator
              state="connecting"
              disconnectedLabel={copy.samples.connectionDisconnected}
              reconnectLabel={copy.samples.connectionReconnect}
              connectingLabel={copy.samples.connectionConnecting}
              recoveredLabel={copy.samples.connectionRecovered}
              reconnectActionLabel={copy.samples.connectionReconnectAria}
              restartActionLabel={copy.samples.connectionRestartAria}
              onReconnect={() => {}}
            />
            <ConnectionIndicator
              state="recovered"
              disconnectedLabel={copy.samples.connectionDisconnected}
              reconnectLabel={copy.samples.connectionReconnect}
              connectingLabel={copy.samples.connectionConnecting}
              recoveredLabel={copy.samples.connectionRecovered}
              reconnectActionLabel={copy.samples.connectionReconnectAria}
              restartActionLabel={copy.samples.connectionRestartAria}
              onReconnect={() => {}}
            />
          </div>
          <DisclosureRow
            icon={<StateDot state="done" />}
            title={copy.samples.disclosureTitle}
            open={disclosureOpen}
            expandable
            onToggle={() => { setDisclosureOpen(v => !v) }}
            collapsedContent={<span>{copy.samples.disclosureCollapsed}</span>}
          >
            <p className={css.sheetBody}>{copy.samples.disclosureBody}</p>
          </DisclosureRow>
          <div className={css.card}>
            <TaskProgress done={1} total={3} active={1} label={copy.samples.progressLabel} />
            <TaskChecklist
              labels={copy.samples.checklistLabels}
              items={[
                { id: '1', content: copy.samples.taskItems[0], status: 'completed' },
                { id: '2', content: copy.samples.taskItems[1], status: 'in_progress' },
                { id: '3', content: copy.samples.taskItems[2], status: 'pending' },
              ]}
            />
          </div>
        </section>

        <section id="catalog-code" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.code}</h2>
          <div className={css.grid}>
            <TerminalBlock
              command={copy.samples.terminalCommand}
              cwd={copy.samples.terminalCwd}
              output={copy.samples.terminalOutput}
              exitCode={0}
              labels={copy.samples.terminalLabels}
            />
            <ReadBlock
              label={copy.samples.readFilePath}
              lang="css"
              totalLines={603}
              lines={copy.samples.readLines.map((line, index) => ({ number: index + 1, text: line }))}
              labels={copy.samples.readLabels}
            />
            <DiffBlock
              diffs={[
                {
                  path: copy.samples.diffFilePath,
                  oldText: copy.samples.diffOldLine,
                  newText: copy.samples.diffNewLine,
                },
              ]}
              labels={copy.samples.diffLabels}
            />
            <SearchBlock
              kind="matches"
              truncated={false}
              total={1}
              files={[
                {
                  path: copy.samples.searchFilePath,
                  matches: [{ lineNumber: 1, line: copy.samples.searchMatchLine }],
                },
              ]}
              labels={copy.samples.searchLabels}
            />
            <WebBlock
              kind="search"
              answer={copy.samples.webAnswer}
              truncated={false}
              sources={[
                {
                  url: copy.samples.webSourceUrl,
                  title: copy.samples.webTitle,
                  snippet: copy.samples.webSnippet,
                },
              ]}
              labels={copy.samples.webLabels}
            />
          </div>
        </section>

        <section id="catalog-markdown" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.markdown}</h2>
          <div className={css.grid}>
            <div className={css.card}>
              <JsonTree
                data={{ palette, tokens: { ink: 'var(--ta-ink)', accent: 'var(--ta-accent)' }, ratios: [17.36, 5.11] }}
                label={copy.samples.jsonLabel}
                labels={copy.samples.jsonCopy}
              />
            </div>
            <div className={css.card}>
              <CodeBlock
                code={copy.samples.codeSample}
                lang="ts"
                lineNumbers
                copyLabel={copy.samples.webLabels.markdown.code.copyLabel}
                copiedLabel={copy.samples.webLabels.markdown.code.copiedLabel}
              />
            </div>
          </div>
          <MarkdownText text={copy.samples.markdownSample} labels={copy.samples.webLabels.markdown} />
        </section>

        <section id="catalog-brand" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.brand}</h2>
          <div className={css.row}>
            <TraceAgentMark size={28} />
            <BrandWordmark size={24} />
            <TraceGlyph size={24} mode="static" />
            <TraceGlyph size={24} mode="beam" />
            <FileTypeIcon path="tokens.ts" />
            <FileTypeIcon path="README.md" />
            <FileTypeIcon kind="folder" />
            <FileTypeIcon kind="pdf" />
            <LinkIcon kind="url" />
            <LinkIcon kind="folder" />
            <LinkIcon kind="code" />
            <LinkIcon kind="image" />
            <LinkIcon kind="document" />
            <ReferenceIcon kind="session" />
            <ReferenceIcon kind="file" />
            <ReferenceIcon kind="folder" />
          </div>
        </section>

        <section id="catalog-proposal" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.proposal}</h2>
          <TokenProposal copy={copy.proposal} />
        </section>

        <section id="catalog-type" className={css.section}>
          <h2 className={css.sectionTitle}>{copy.sections.type}</h2>
          <TypeComparison copy={copy.typeComparison} tokens={copy.proposal} />
        </section>
      </main>

      <Modal
        open={modalOpen}
        onClose={() => { setModalOpen(false) }}
        title={copy.samples.modalTitle}
        description={copy.samples.modalDescription}
        closeLabel={copy.samples.modalClose}
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setModalOpen(false) }}>{copy.samples.riskCancel}</Button>
            <Button variant="primary" onClick={() => { setModalOpen(false) }}>{copy.samples.modalConfirm}</Button>
          </>
        )}
      >
        <p className={css.sheetBody}>{copy.samples.modalBody}</p>
      </Modal>

      <BottomSheet
        open={sheetOpen}
        onClose={() => { setSheetOpen(false) }}
        title={copy.samples.sheetTitle}
        heading
      >
        <p className={css.sheetBody}>{copy.samples.sheetBody}</p>
      </BottomSheet>

      <RiskConfirmation
        open={riskOpen}
        title={copy.samples.riskTitle}
        description={copy.samples.riskDescription}
        acknowledgeLabel={copy.samples.riskAck}
        cancelLabel={copy.samples.riskCancel}
        closeLabel={copy.samples.modalClose}
        confirmLabel={copy.samples.riskConfirm}
        acknowledged={riskAck}
        onAcknowledgedChange={setRiskAck}
        onCancel={() => {
          setRiskOpen(false)
          setRiskAck(false)
        }}
        onConfirm={() => {
          setRiskOpen(false)
          setRiskAck(false)
        }}
      />

      {toastSeq > 0 && (
        <Toast
          key={toastSeq}
          text={copy.samples.toastMessage}
          onDone={() => { setToastSeq(0) }}
        />
      )}
    </div>
  )
}

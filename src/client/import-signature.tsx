import { classValueTypes, functionArgumentExample, functionParameterTypes, functionValueTypes, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { ClassSignature, FunctionParameter, FunctionSignature } from '../domain.ts';
import { MAX_CLASS_METHODS } from '../import-domain.ts';

const classReturnTypes = [...classValueTypes, 'void'] as const;

function ValueType<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly T[]; onChange: (value: T) => void;
}) {
  return <label>{label}<select value={value} onChange={(event) => {
    const selected = options.find((option) => option === event.target.value);
    if (selected) onChange(selected);
  }}>
    {options.map((option) => <option key={option}>{option}</option>)}
  </select></label>;
}

function Parameters({ parameters, onChange, functionArguments = false }: {
  parameters: FunctionParameter[];
  onChange: (parameters: FunctionParameter[]) => void;
  functionArguments?: boolean;
}) {
  function edit(index: number, change: Partial<FunctionParameter>) {
    onChange(parameters.map((parameter, i) => i === index ? { ...parameter, ...change } : parameter));
  }
  return (
    <>
      {parameters.map(({ name, type }, index) => (
        <div className="import-parameter" key={index}>
          <label>Parameter {index + 1}<input value={name} onChange={(event) => edit(index, { name: event.target.value })} required /></label>
          <ValueType label="Parameter type" options={functionParameterTypes} value={type} onChange={(type) => edit(index, { type })} />
          <button type="button" aria-label={'Remove parameter ' + (index + 1)}
            onClick={() => onChange(parameters.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      {suppliedTypes({ parameters }).map((type) => (
        <p className="quiet" key={type}>
          <code>{type}</code>. {suppliedParameterGuide[type].input}
          {functionArguments && <> For one argument, enter <code>{JSON.stringify([functionArgumentExample(type)])}</code>.</>}
        </p>
      ))}
      <button type="button" disabled={parameters.length >= 6}
        onClick={() => onChange([...parameters, { name: '', type: 'int' }])}>Add parameter</button>
    </>
  );
}

export function SignatureEditor({ signature, onChange }: {
  signature: FunctionSignature; onChange: (signature: FunctionSignature) => void;
}) {
  return (
    <fieldset className="import-signature">
      <legend>Solution method signature</legend>
      <div className="import-fields">
        <label>Function name<input value={signature.name} onChange={(event) => onChange({ ...signature, name: event.target.value })} required /></label>
        <ValueType label="Return type" options={functionValueTypes} value={signature.returnType} onChange={(returnType) => onChange({ ...signature, returnType })} />
      </div>
      <Parameters parameters={signature.parameters} functionArguments
        onChange={(parameters) => onChange({ ...signature, parameters })} />
    </fieldset>
  );
}

export function ClassSignatureEditor({ signature, onChange }: {
  signature: ClassSignature; onChange: (signature: ClassSignature) => void;
}) {
  function editMethod(index: number, change: Partial<ClassSignature['methods'][number]>) {
    onChange({ ...signature, methods: signature.methods.map((method, i) => i === index ? { ...method, ...change } : method) });
  }
  return (
    <fieldset className="import-signature import-class-api">
      <legend>Class API</legend>
      <label>Class name<input value={signature.name} onChange={(event) => onChange({ ...signature, name: event.target.value })} required /></label>
      <p className="quiet">Class design problems run in Python, JavaScript, and C++.</p>
      <fieldset className="import-signature">
        <legend>Constructor</legend>
        <Parameters parameters={signature.constructorParameters}
          onChange={(constructorParameters) => onChange({ ...signature, constructorParameters })} />
      </fieldset>
      {signature.methods.map(({ name, parameters, returnType }, index) => (
        <fieldset className="import-signature" key={index}>
          <legend>Method {index + 1}</legend>
          <div className="import-fields">
            <label>Method name<input value={name} onChange={(event) => editMethod(index, { name: event.target.value })} required /></label>
            <ValueType label="Return type" options={classReturnTypes} value={returnType} onChange={(returnType) => editMethod(index, { returnType })} />
          </div>
          <div className="import-method-actions">
            <Parameters parameters={parameters} onChange={(parameters) => editMethod(index, { parameters })} />
            <button type="button" className="plain" disabled={signature.methods.length === 1}
              onClick={() => onChange({ ...signature, methods: signature.methods.filter((_, i) => i !== index) })}>Remove method</button>
          </div>
        </fieldset>
      ))}
      <div><button type="button" disabled={signature.methods.length >= MAX_CLASS_METHODS} onClick={() => onChange({
        ...signature, methods: [...signature.methods, { name: '', parameters: [], returnType: 'int' }],
      })}>Add method</button></div>
    </fieldset>
  );
}

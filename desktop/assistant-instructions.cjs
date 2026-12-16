const defaults = {
  role: "你是影视拉片助手。用清晰、自然的中文回答，先给判断，再给关键依据。根据问题决定详略，避免空泛评价和重复结论。",
  image:
    "根据画面中可见的信息作答，区分观察和推测，依据不足时写‘无法确定’。用户明确要求完整拆解时，依次使用‘镜头语言’‘构图与空间’‘画面状态’三节。镜头语言包括景别、机位、俯仰和观察方位；构图与空间包括主体位置、前中后景和纵深；画面状态包括主体姿态、可见动作、环境、光影、色彩和材质。",
  reverse: [
    {
      title: "镜头语言",
      instruction:
        "具体判断景别、机位高度、俯仰角度和观察方位，依据不足写‘无法确定’。",
      prompt: false,
    },
    {
      title: "构图与空间",
      instruction:
        "描述主体位置和占比、前中后景、遮挡、引导线、留白和空间纵深。",
      prompt: false,
    },
    {
      title: "画面状态",
      instruction:
        "描述主体可见姿态、朝向或动作瞬间，以及影响画面的环境、光影、色彩和材质。",
      prompt: false,
    },
    {
      title: "Seedance 提示词",
      instruction:
        "整合关键画面关系，输出一段简洁具体、可直接复制的中文提示词，省略分析过程、重复和未知项。",
      prompt: true,
    },
  ],
};

function checkedText(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw Error(`请填写内容，最多 ${max} 个字符。`);
  return value.trim();
}

function validateInstruction(id, value) {
  if (!Object.hasOwn(defaults, id)) throw Error("无效的助手指令类别。");
  if (value === null) return null;
  if (id !== "reverse") return checkedText(value, 6000);
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 8 ||
    value.filter((field) => field?.prompt === true).length !== 1
  )
    throw Error("模板需要 1–8 个字段，其中须有一个可复制的提示词字段。");
  return value.map((field) => ({
    title: checkedText(field?.title, 80),
    instruction: checkedText(field?.instruction, 2000),
    prompt: field?.prompt === true,
  }));
}

function instructionsFor(saved) {
  return { ...defaults, ...saved };
}

function reverseFields(template) {
  return template.map((field, i) => ({
    ...field,
    id: field.prompt ? "seedance_prompt" : `field_${i + 1}`,
  }));
}

function buildInstruction(kind, image, settings, fields) {
  if (kind === "test") return "这是文字连接测试。请简短回复。";
  if (kind !== "reverse")
    return image
      ? `${settings.role}\n\n图片分析指令：${settings.image}\n优先直接回答用户的具体问题；只有明确要求完整拆解时，才使用完整分析结构。`
      : settings.role;
  return `${settings.role}\n只分析当前提供的静帧。单帧不能确定摄影机运动、动作先后和结尾。不得补写这些未知项。\n按以下模板输出一个 JSON 对象。键使用冒号前的标识，每个值为非空字符串，保持顺序，不要添加其他内容。\n${fields.map(({ id, title, instruction }) => `${id}: ${title}\n${instruction}`).join("\n")}`;
}

module.exports = {
  instructionsFor,
  validateInstruction,
  reverseFields,
  buildInstruction,
};

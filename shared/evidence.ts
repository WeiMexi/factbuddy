const topics = {
  probation: { match: /试用期|公积金|社保/, query: '试用期 社保 入职经验' },
  salary: { match: /薪资|薪酬|期权|底薪|绩效|年薪/, query: '谈薪 期权 招聘承诺 经验' },
  overtime: { match: /弹性|工时|加班|值班/, query: '弹性工作制 加班 入职经验' },
  deposit: { match: /押金|退租|扣费|折旧/, query: '租房 退租 押金 经验' },
  rent: { match: /水电|租房|房源|租赁/, query: '租房 水电 合同 避坑' },
  returns: { match: /拆封|退货|售后|质保|保修/, query: '网购 拆封 退货规则 经验' },
  specs: { match: /限时|旗舰|芯片|平替/, query: '数码 参数 购买经验' },
};

export function evidenceTopic(text: string) {
  return Object.entries(topics).find(([, value]) => value.match.test(text))?.[0];
}

export function evidenceQuery(topic: unknown) {
  return typeof topic === 'string' && Object.hasOwn(topics, topic) ? topics[topic as keyof typeof topics].query : undefined;
}

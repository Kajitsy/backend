export class BaseTrafficLimitCategoryEntity {
    public uuid: string;
    public name: string;
    public description: string | null;

    constructor(category: Partial<BaseTrafficLimitCategoryEntity>) {
        Object.assign(this, category);
        this.description = category.description ?? null;
    }
}

export class TrafficLimitCategoryEntity extends BaseTrafficLimitCategoryEntity {
    public nodesCount: number;
    public usersCount: number;
    public createdAt: Date;
    public updatedAt: Date;

    constructor(
        category: Partial<
            Omit<TrafficLimitCategoryEntity, 'nodesCount' | 'usersCount'> & {
                nodesCount?: number | string | bigint | null;
                usersCount?: number | string | bigint | null;
            }
        >,
    ) {
        super(category);
        Object.assign(this, category);
        this.description = category.description ?? null;
        this.nodesCount = Number(category.nodesCount ?? 0);
        this.usersCount = Number(category.usersCount ?? 0);
    }
}

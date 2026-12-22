import type { INodeRemovalFilter } from '../../repositories/nodes.repository';

export class RemoveUsersFromNodeEvent {
    constructor(
        public readonly users: {
            id: bigint;
            vlessUuid: string;
        }[],
        public readonly nodeFilter?: INodeRemovalFilter,
    ) {}
}

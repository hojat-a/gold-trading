import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { NotFoundError } from '../../common/errors/domain.error';
import { User, UserDocument } from './user.schema';

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  list(): Promise<UserDocument[]> {
    return this.userModel.find().sort({ _id: 1 }).exec();
  }

  async assertExists(userId: Types.ObjectId): Promise<void> {
    if (!(await this.userModel.exists({ _id: userId }))) {
      throw new NotFoundError('User', userId.toHexString());
    }
  }

  /** Creates a user with a caller-chosen id. Throws a duplicate-key error if it already exists. */
  async create(
    user: { id: Types.ObjectId; name: string },
    session: ClientSession,
  ): Promise<UserDocument> {
    const [created] = await this.userModel.create([{ _id: user.id, name: user.name }], { session });
    return created;
  }
}
